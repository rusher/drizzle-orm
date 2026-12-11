import { entityKind } from '~/entity.ts';
import { DrizzleError } from '~/errors.ts';
import { MySqlAsyncInsertBase } from '~/mysql-core/async/insert.ts';
import type { MySqlAsyncRuntimeHKT } from '~/mysql-core/async/session.ts';
import type { MySqlColumn } from '~/mysql-core/columns/common.ts';
import type {
	MySqlInsertHKTBase,
	MySqlInsertOnDuplicateKeyUpdateConfig,
	MySqlInsertReturning,
	MySqlInsertWithout,
} from '~/mysql-core/query-builders/insert.ts';
import type { SelectedFieldsFlat } from '~/mysql-core/query-builders/select.types.ts';
import type { MySqlQueryResultHKT } from '~/mysql-core/session.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';
import type { SelectResultFields } from '~/query-builders/select.types.ts';
import { type InferSelectModel, Table } from '~/table.ts';
import { applyMixins, type Assume } from '~/utils.ts';
import type { MariaDbDialect } from '../dialect.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';
import { orderReturning, prepareReturning } from './returning.ts';
import { MariaDbRunnableQuery } from './runnable.ts';

export interface MariaDbInsertHKT extends MySqlInsertHKTBase {
	runtime: MySqlAsyncRuntimeHKT;
	// Rows to return without a row to read are the ids of `$returningId()` in the MySQL types. Here they are the rows
	// of a `returning` clause, which the query has one of
	_type: [this['row']] extends [never]
		? this['returning'] extends undefined ? MariaDbInsertOf<this, this['excludedMethods'], never>
		: this['dynamic'] extends true ? MariaDbInsertOf<this, this['excludedMethods'], this['returning']>
		: Omit<MariaDbInsertOf<this, this['excludedMethods'] | 'returning', this['returning']>, 'returning'>
		: MariaDbInsertOf<this, this['excludedMethods'], this['row']>;
}

type MariaDbInsertOf<T extends MySqlInsertHKTBase, TExcludedMethods extends string, TRow> = MariaDbInsertBase<
	Assume<T['table'], MySqlTable>,
	Assume<T['queryResult'], MySqlQueryResultHKT>,
	Assume<T['returning'], Record<string, unknown> | undefined>,
	T['dynamic'],
	TExcludedMethods,
	TRow
>;

export type AnyMariaDbInsert = MariaDbInsertBase<any, any, any, any, any, any>;

/** An `insert` once it has a `returning` clause: it results in the rows of the clause */
export type MariaDbInsertReturning<
	T extends AnyMariaDbInsert,
	TDynamic extends boolean,
	TRow extends Record<string, unknown>,
> = TDynamic extends true ? MariaDbInsertBase<T['_']['table'], T['_']['queryResult'], TRow, true, never, TRow>
	: Omit<
		MariaDbInsertBase<
			T['_']['table'],
			T['_']['queryResult'],
			TRow,
			false,
			T['_']['excludedMethods'] | 'returning' | '$returningId',
			TRow
		>,
		T['_']['excludedMethods'] | 'returning' | '$returningId'
	>;

export class MariaDbInsertBase<
	TTable extends MySqlTable,
	TQueryResult extends MySqlQueryResultHKT,
	TReturning extends Record<string, unknown> | undefined = undefined,
	TDynamic extends boolean = false,
	TExcludedMethods extends string = never,
	TRow = never,
> extends MySqlAsyncInsertBase<TTable, TQueryResult, TReturning, TDynamic, TExcludedMethods, TRow> {
	static override readonly [entityKind]: string = 'MariaDbInsert';

	declare readonly _:
		& Omit<MySqlAsyncInsertBase<TTable, TQueryResult, TReturning, TDynamic, TExcludedMethods, TRow>['_'], 'hkt'>
		& { readonly hkt: MariaDbInsertHKT };

	declare protected session: MariaDbSession<any, any>;
	declare protected dialect: MariaDbDialect;

	/** Whether the `returning` clause is the one of `$returningId()` */
	private returnsIds = false;

	/**
	 * Adds a `returning` clause to the query.
	 *
	 * Calling this method will return the specified fields of the inserted rows. If no fields are specified, all
	 * fields will be returned. After `onDuplicateKeyUpdate`, the rows are the inserted and the updated ones.
	 *
	 * @example
	 * ```ts
	 * // Insert one row and return all fields
	 * const insertedCar: Car[] = await db.insert(cars)
	 *   .values({ brand: 'BMW' })
	 *   .returning();
	 *
	 * // Insert one row and return only the id
	 * const insertedCarId: { id: number }[] = await db.insert(cars)
	 *   .values({ brand: 'BMW' })
	 *   .returning({ id: cars.id });
	 * ```
	 */
	returning(): MariaDbInsertReturning<this, TDynamic, InferSelectModel<TTable>>;
	returning<TSelectedFields extends SelectedFieldsFlat>(
		fields: TSelectedFields,
	): MariaDbInsertReturning<this, TDynamic, SelectResultFields<TSelectedFields>>;
	returning(fields: SelectedFieldsFlat = this.config.table[Table.Symbol.Columns]): unknown {
		this.config.returning = orderReturning(fields, this.dialect);
		this.returnsIds = false;
		return this;
	}

	/**
	 * The same ids as MySQL: of the primary key columns that the database or a `$defaultFn` generates. They are read
	 * from a `returning` clause, as the values the server stored
	 */
	override $returningId(): MySqlInsertReturning<this> {
		if (this.config.onConflict) throw new DrizzleError({ message: returningIdWithOnDuplicateKeyUpdate });

		const ids: Record<string, MySqlColumn> = {};
		const columns: Record<string, MySqlColumn & { autoIncrement?: boolean }> = this.config.table[Table.Symbol.Columns];
		for (const key of Object.keys(columns)) {
			const column = columns[key]!;
			if (column.primary && (column.autoIncrement || column.defaultFn !== undefined)) ids[key] = column;
		}
		// Without such a column there is no clause, and no row
		this.config.returning = Object.keys(ids).length > 0 ? orderReturning(ids, this.dialect) : [];
		this.returnsIds = true;
		return this as any;
	}

	/** After `returning()` as well as before it: the clause closes the statement wherever it is called */
	override onDuplicateKeyUpdate(
		config: MySqlInsertOnDuplicateKeyUpdateConfig<this>,
	): MySqlInsertWithout<this, TDynamic, 'onDuplicateKeyUpdate' | '$returningId'> {
		if (this.returnsIds) throw new DrizzleError({ message: returningIdWithOnDuplicateKeyUpdate });

		// The MySQL builder refuses every statement that has rows to return: its own are the ones of `$returningId()`
		const { returning } = this.config;
		this.config.returning = undefined;
		try {
			return super.onDuplicateKeyUpdate(config);
		} finally {
			this.config.returning = returning;
		}
	}

	/** @internal */
	override _prepare(): MariaDbPreparedQuery<any> {
		const { returning } = this.config;
		// Without rows to return, the mapper of the MySQL builder gives the same empty result. With some, they are
		// the rows of a `returning` clause: ids are not deduced from the first inserted one
		return returning?.length
			? prepareReturning(this, this.session, this.dialect, returning)
			: super._prepare() as MariaDbPreparedQuery<any>;
	}
}

const returningIdWithOnDuplicateKeyUpdate =
	'`$returningId` cannot be used with `onDuplicateKeyUpdate`: use `returning`, which returns the updated rows too';

applyMixins(MariaDbInsertBase, [MariaDbRunnableQuery]);
