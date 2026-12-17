import { aliasedTable } from '~/alias.ts';
import { entityKind } from '~/entity.ts';
import { DrizzleError } from '~/errors.ts';
import { MySqlDialect } from '~/mysql-core/dialect.ts';
import type { MySqlBuildRelationalQueryConfig, MySqlDialectConfig } from '~/mysql-core/dialect.ts';
import type { MySqlInsertConfig } from '~/mysql-core/query-builders/insert.ts';
import type { MySqlSelectConfig, SelectedFieldsOrdered } from '~/mysql-core/query-builders/select.types.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';
import type { AnyOne, BuildRelationalQueryResult, DBQueryConfigRoot, WithContainer } from '~/relations.ts';
import {
	buildRqbColumn,
	buildRqbColumns,
	collectSubquery,
	getTableAsAliasSQL,
	relationalQueryWhereToSQL,
	type RelationalWithSubqueries,
	relationExtrasToSQL,
	relationsOrderToSQL,
	relationToSQL,
} from '~/relations.ts';
import { commonStringChunks, StringChunk } from '~/sql/common-chunks.ts';
import { SQL, sql } from '~/sql/sql.ts';
import type { SQLChunk } from '~/sql/sql.ts';
import { Qualifier, TableColumns } from '~/table.ts';
import type { MariaDbCodecs } from './codecs.ts';
import type { MariaDbDeleteConfig } from './query-builders/delete.ts';
import type { MariaDbUpdateConfig } from './query-builders/update.ts';
import {
	formatMariaDbVersion,
	isMariaDbVersionAtLeast,
	MARIADB_MINIMUM_VERSION,
	mariadbCapabilities,
	type MariaDbCapability,
	type MariaDbVersion,
	parseMariaDbVersion,
} from './version.ts';

export interface MariaDbDialectConfig extends Omit<MySqlDialectConfig, 'codecs'> {
	/** Codecs of MySQL's types and of the ones only MariaDB has */
	codecs?: MariaDbCodecs;
	/**
	 * Version of the MariaDB server, like `'11.8.2'`. When set, it is used as is and the server is never asked for
	 * its version
	 */
	serverVersion?: string | MariaDbVersion;
}

const mariadbStringChunks = {
	jsonObjectOpen: new StringChunk('json_object('),
	jsonArrayAggOpen: new StringChunk('coalesce(json_arrayagg(json_object('),
	jsonArrayAggClose: new StringChunk('), json_array())'),
	returning: new StringChunk(' returning '),
} as const;

export class MariaDbDialect extends MySqlDialect {
	static override readonly [entityKind]: string = 'MariaDbDialect';

	/** Configured, or read from the server. Once known it does not change */
	private version: MariaDbVersion | undefined;

	constructor(config?: MariaDbDialectConfig) {
		super(config);

		if (config?.serverVersion !== undefined) this.setVersion(parseMariaDbVersion(config.serverVersion));
	}

	/** Version SQL is generated for: the configured one, else the server's own once known, else the minimum one */
	get serverVersion(): MariaDbVersion {
		return this.version ?? MARIADB_MINIMUM_VERSION;
	}

	/** Whether the server version is known: configured, or read from the server */
	get isServerVersionKnown(): boolean {
		return this.version !== undefined;
	}

	/**
	 * @internal
	 * Sets the version read from the server. A version that is already known is kept
	 */
	setDetectedServerVersion(version: MariaDbVersion): void {
		if (this.version === undefined) this.setVersion(version);
	}

	private setVersion(version: MariaDbVersion): void {
		this.version = version;
		if (isMariaDbVersionAtLeast(version, MARIADB_MINIMUM_VERSION)) return;

		console.warn(
			`MariaDB ${formatMariaDbVersion(version)} is older than ${
				formatMariaDbVersion(MARIADB_MINIMUM_VERSION)
			}, the oldest version drizzle-orm supports: some queries may fail`,
		);
	}

	/** Whether SQL of a version-dependent feature can be generated: `false` until the server version is known */
	supports(capability: MariaDbCapability): boolean {
		return isMariaDbVersionAtLeast(this.serverVersion, mariadbCapabilities[capability]);
	}

	/**
	 * Throws when the server is known not to support a feature. While its version is not known the query is let
	 * through, and the server decides
	 */
	protected assertSupports(capability: MariaDbCapability, feature: string): void {
		if (this.version === undefined || this.supports(capability)) return;

		throw new DrizzleError({
			message: `${feature} requires MariaDB ${
				formatMariaDbVersion(mariadbCapabilities[capability])
			} or later, the server version is ${formatMariaDbVersion(this.version)}`,
		});
	}

	/** MariaDB has no `for share`: a shared lock is `lock in share mode` */
	protected override buildLockingClause(lockingClause: MySqlSelectConfig['lockingClause']): SQL | undefined {
		if (!lockingClause) return undefined;

		const { config, strength } = lockingClause;
		return sql.raw(
			`${strength === 'share' ? ' lock in share mode' : ' for update'}${
				config.noWait ? ' nowait' : config.skipLocked ? ' skip locked' : ''
			}`,
		);
	}

	/** `lateral` is not part of MariaDB's syntax, whichever builder the join comes from */
	override buildSelectQuery(config: MySqlSelectConfig): SQL {
		if (config.joins?.some((join) => join.lateral)) {
			throw new DrizzleError({ message: 'MariaDB does not support lateral joins' });
		}

		return super.buildSelectQuery(config);
	}

	override buildUpdateQuery(config: MariaDbUpdateConfig): SQL {
		if (config.withList?.length) this.assertSupports('cteInUpdateDelete', '`with ... update`');
		if (!config.returning) return super.buildUpdateQuery(config);

		this.assertSupports('updateReturning', '`update ... returning`');
		return this.buildReturning(config, config.returning, (statement) => super.buildUpdateQuery(statement));
	}

	override buildDeleteQuery(config: MariaDbDeleteConfig): SQL {
		if (config.withList?.length) this.assertSupports('cteInUpdateDelete', '`with ... delete`');
		if (!config.returning) return super.buildDeleteQuery(config);

		return this.buildReturning(config, config.returning, (statement) => super.buildDeleteQuery(statement));
	}

	/** `returning()` and `$returningId()` are a real `returning` clause: the rows are the ones the server inserted */
	override buildInsertQuery(config: MySqlInsertConfig): { sql: SQL; generatedIds: Record<string, unknown>[] } {
		if (!config.returning?.length) return super.buildInsertQuery(config);

		let generatedIds: Record<string, unknown>[] = [];
		const sql = this.buildReturning(config, config.returning, (statement) => {
			const built = super.buildInsertQuery(statement);
			generatedIds = built.generatedIds;
			return built.sql;
		});
		return { sql, generatedIds };
	}

	/** A statement followed by its `returning` clause, which goes before the comment that closes the query */
	private buildReturning<TConfig extends { table: MySqlTable; comment?: SQL }>(
		config: TConfig,
		returning: SelectedFieldsOrdered,
		buildStatement: (config: TConfig) => SQL,
	): SQL {
		const { comment } = config;
		const chunks: SQLChunk[] = [
			buildStatement(comment === undefined ? config : { ...config, comment: undefined }),
			mariadbStringChunks.returning,
			this.buildSelection(returning, { isSingleTable: true, table: config.table }),
		];
		if (comment !== undefined) chunks.push(commonStringChunks[' '], comment);

		return new SQL(chunks);
	}

	/**
	 * MariaDB has no `lateral` and a derived table cannot refer to the outer query, so a relation is a correlated
	 * scalar subquery in the selection of its parent: `json_object()` of one row, or `json_arrayagg()` of its rows,
	 * ordered and limited inside the aggregate
	 */
	protected override collectRelationalQuery({
		schema,
		table,
		tableConfig,
		queryConfig: config,
		relationWhere,
		mode,
		errorPath,
		depth,
		isNestedMany,
		through,
		nested,
		withSubqueries,
		strategy,
	}: MySqlBuildRelationalQueryConfig, collectTo: SQLChunk[]): BuildRelationalQueryResult['selection'] {
		const selection: BuildRelationalQueryResult['selection'] = [];
		const isSingle = mode === 'first';
		const params = config === true ? undefined : config;
		const currentPath = errorPath ?? '';
		const currentDepth = depth ?? 0;
		const isOptimized = (currentDepth ? strategy : params?.strategy) !== 'basic';
		const collector: RelationalWithSubqueries = withSubqueries ?? { subqueries: new Map() };
		if (!currentDepth) {
			collectSubquery(collector, table);
			table = aliasedTable(table, `d${currentDepth}`);
		}
		const tableRef = table[Qualifier];
		const columns = tableConfig.table[TableColumns] as Record<string, unknown>;

		const limit = isSingle ? 1 : params?.limit;
		const offset = params?.offset;

		const { sql: where, hasRelationFilters } = relationalQueryWhereToSQL(
			table,
			params,
			tableConfig.relations,
			schema,
			collector,
			relationWhere,
		);
		const order = params?.orderBy
			? relationsOrderToSQL(table, params.orderBy, tableConfig.relations, schema, collector)
			: undefined;

		const withParam = params ? (params as WithContainer).with : undefined;
		const withKeys: string[] = [];
		if (withParam) {
			for (const key of Object.keys(withParam)) {
				if (withParam[key]) withKeys.push(key);
			}
		}

		// Reserved for `with` clause, filled once all subqueries are collected
		const withIdx = currentDepth ? -1 : collectTo.length;
		if (!currentDepth) collectTo.push(undefined);

		let selected = 0;
		if (nested) {
			collectTo.push(
				commonStringChunks['(select '],
				isNestedMany ? mariadbStringChunks.jsonArrayAggOpen : mariadbStringChunks.jsonObjectOpen,
			);

			// Each field is a pair of the JSON object: `'key', <field>`
			for (const k of selectedColumnKeys(columns, params?.columns)) {
				if (selected++) collectTo.push(commonStringChunks[', ']);
				collectTo.push(this.jsonKeyChunk(k));
				buildRqbColumn(tableRef, columns[k], k, true, selection, tableConfig.name, this.codecs, collectTo);
				// It pushed `<field> as <key>`: a pair has no alias
				if (collectTo[collectTo.length - 2] !== commonStringChunks[' as ']) {
					throw new DrizzleError({ message: 'Unexpected shape of a column of a relational query' });
				}
				collectTo.length -= 2;
			}

			if (params?.extras) {
				for (const extra of relationExtrasToSQL(table, params.extras, this.codecs, true).selection) {
					if (selected++) collectTo.push(commonStringChunks[', ']);
					collectTo.push(this.jsonKeyChunk(extra.key));
					collectUnaliasedExtra(extra.field as SQL, collectTo);
					selection.push(extra);
				}
			}
		} else {
			collectTo.push(commonStringChunks['select ']);
			const hasColumns = buildRqbColumns(
				tableRef,
				columns,
				selection,
				false,
				tableConfig.name,
				this.codecs,
				collectTo,
				params?.columns,
			);
			if (hasColumns) ++selected;
			if (params?.extras) {
				const mark = collectTo.length;
				if (selected) collectTo.push(commonStringChunks[', ']);
				const extras = relationExtrasToSQL(table, params.extras, this.codecs, false, collectTo);
				selection.push(...extras.selection);
				if (extras.sql) ++selected;
				else collectTo.length = mark;
			}
		}

		for (const k of withKeys) {
			const join = withParam![k]!;
			const relation = tableConfig.relations[k];
			if (!relation) throw new DrizzleError({ message: `Unknown relation "${tableConfig.name}" -> "${k}"` });
			const isSingleRelation = relation.relationType === 'one';
			collectSubquery(collector, relation.targetTable);
			collectSubquery(collector, relation.throughTable);

			const targetTable = aliasedTable(relation.targetTable, `d${currentDepth + 1}`);
			const throughTable = relation.throughTable
				? aliasedTable(relation.throughTable, `tr${currentDepth}`)
				: undefined;

			const { filter, joinCondition } = relationToSQL(relation, table, targetTable, throughTable);

			if (selected++) collectTo.push(commonStringChunks[', ']);
			if (nested) collectTo.push(this.jsonKeyChunk(k));
			const innerSelection = this.collectRelationalQuery({
				table: targetTable,
				mode: isSingleRelation ? 'first' : 'many',
				schema,
				queryConfig: join as DBQueryConfigRoot,
				tableConfig: schema[relation.targetTableName]!,
				relationWhere: filter,
				errorPath: `${currentPath.length ? `${currentPath}.` : ''}${k}`,
				depth: currentDepth + 1,
				withSubqueries: collector,
				strategy: currentDepth ? strategy : params?.strategy,
				isNestedMany: !isSingleRelation,
				through: throughTable ? { table: throughTable, condition: joinCondition! } : undefined,
				nested: true,
			}, collectTo);
			if (!nested) collectTo.push(commonStringChunks[' as '], sql.identifier(k));

			selection.push({
				field: targetTable,
				fieldType: 'Nested',
				key: k,
				selection: innerSelection,
				isArray: !isSingleRelation,
				isOptional: ((relation as AnyOne).optional ?? false)
					|| (join !== true
						&& !!(join as Exclude<typeof join, boolean | undefined>)
							.where),
			});
		}

		if (!selected) {
			throw new DrizzleError({
				message: `No fields selected for table "${tableConfig.name}"${currentPath ? ` ("${currentPath}")` : ''}`,
			});
		}

		if (nested) {
			// Closes `json_object(`
			collectTo.push(commonStringChunks[')']);
			if (isNestedMany) {
				// The rows of the aggregate are ordered and limited inside of it
				if (order) collectTo.push(commonStringChunks[' order by '], ...order);
				this.collectLimitOffset(collectTo, limit, offset);
				collectTo.push(mariadbStringChunks.jsonArrayAggClose);
			}

			collectTo.push(commonStringChunks[' from ']);
			getTableAsAliasSQL(table, collectTo);
			if (through) {
				collectTo.push(commonStringChunks[' inner join ']);
				getTableAsAliasSQL(through.table, collectTo);
				collectTo.push(commonStringChunks[' on '], ...through.condition);
			}
			if (where) collectTo.push(commonStringChunks[' where '], ...where);
			if (!isNestedMany) {
				if (order) collectTo.push(commonStringChunks[' order by '], ...order);
				// The row of a single relation: a constant, which saves a parameter per relation
				collectTo.push(commonStringChunks[' limit 1']);
			}
			collectTo.push(commonStringChunks[')']);

			return selection;
		}

		// Limiting the table in a derived table first restricts the relations' subqueries to the rows that are
		// returned, whenever the rows have to be sorted or skipped. Unordered `offset` isn't handled for tables
		// filtered by relations, same as in MySQL
		const isWrapped = withKeys.length > 0 && isOptimized && limit !== undefined
			&& (!!order || (offset !== undefined && !hasRelationFilters));

		collectTo.push(commonStringChunks[' from ']);
		if (isWrapped) collectTo.push(commonStringChunks['(select '], tableRef, commonStringChunks['.* from ']);
		getTableAsAliasSQL(table, collectTo);
		if (where) collectTo.push(commonStringChunks[' where '], ...where);
		if (order) collectTo.push(commonStringChunks[' order by '], ...order);
		this.collectLimitOffset(collectTo, limit, offset);
		if (isWrapped) {
			collectTo.push(commonStringChunks[') as '], tableRef);
			if (order) collectTo.push(commonStringChunks[' order by '], ...order);
		}
		if (config !== true && config?.comment) collectTo.push(commonStringChunks[' '], sql.comment(config.comment));

		if (withIdx !== -1) collectTo[withIdx] = this.buildWithCTE([...collector.subqueries.values()]);

		return selection;
	}
}

/** Keys of the columns a relational query selects, the same ones as `buildRqbColumns` */
function selectedColumnKeys(columns: Record<string, unknown>, config?: Record<string, boolean | undefined>): string[] {
	if (!config) return Object.keys(columns);

	const included = Object.keys(config).filter((key) => config[key]);
	// Columns are either listed, or all of them but the ones set to `false`
	return included.length > 0 || !Object.values(config).includes(false)
		? included
		: Object.keys(columns).filter((key) => config[key] !== false);
}

/** Pushes an extra field of a relational query without the alias `relationExtrasToSQL` gives it */
function collectUnaliasedExtra(extra: SQL, collectTo: SQLChunk[]): void {
	const chunks = extra.queryChunks;
	const last = chunks.length - 2;
	const separator = chunks[last];
	const isClosed = separator === commonStringChunks[') as '];
	if (!isClosed && separator !== commonStringChunks[' as ']) {
		throw new DrizzleError({ message: 'Unexpected shape of an extra field of a relational query' });
	}

	for (let i = 0; i < last; i++) collectTo.push(chunks[i]);
	if (isClosed) collectTo.push(commonStringChunks[')']);
}
