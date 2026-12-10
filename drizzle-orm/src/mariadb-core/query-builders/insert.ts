import { entityKind } from '~/entity.ts';
import { MySqlAsyncInsertBase } from '~/mysql-core/async/insert.ts';
import type { MySqlAsyncRuntimeHKT } from '~/mysql-core/async/session.ts';
import type { MySqlColumn } from '~/mysql-core/columns/common.ts';
import type { MySqlInsertHKTBase, MySqlInsertReturning } from '~/mysql-core/query-builders/insert.ts';
import type { SelectedFieldsFlat } from '~/mysql-core/query-builders/select.types.ts';
import type { MySqlQueryResultHKT } from '~/mysql-core/session.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';
import type { SelectResultFields } from '~/query-builders/select.types.ts';
import { type InferSelectModel, Table } from '~/table.ts';
import { applyMixins, type Assume, orderSelectedFields } from '~/utils.ts';
import type { MariaDbDialect } from '../dialect.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';
import { prepareReturning } from './returning.ts';
import { MariaDbRunnableQuery } from './runnable.ts';

export interface MariaDbInsertHKT extends MySqlInsertHKTBase {
	runtime: MySqlAsyncRuntimeHKT;
	_type: MariaDbInsertBase<
		Assume<this['table'], MySqlTable>,
		Assume<this['queryResult'], MySqlQueryResultHKT>,
		Assume<this['returning'], Record<string, unknown> | undefined>,
		this['dynamic'],
		this['excludedMethods'],
		this['row']
	>;
}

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

	declare readonly _: MySqlAsyncInsertBase<TTable, TQueryResult, TReturning, TDynamic, TExcludedMethods, TRow>['_'] & {
		readonly hkt: MariaDbInsertHKT;
	};

	declare protected session: MariaDbSession<any, any>;
	declare protected dialect: MariaDbDialect;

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
		this.config.returning = orderSelectedFields<MySqlColumn>(fields, undefined, this.dialect.codecs);
		return this;
	}

	/** The same ids as MySQL: of the primary key columns that the database or a `$defaultFn` generates */
	override $returningId(): MySqlInsertReturning<this> {
		super.$returningId();
		this.config.returning = this.config.returning!.filter(({ field }) => {
			const column = field as { autoIncrement?: boolean; defaultFn?: unknown };
			return column.autoIncrement || column.defaultFn !== undefined;
		});
		return this as any;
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

applyMixins(MariaDbInsertBase, [MariaDbRunnableQuery]);
