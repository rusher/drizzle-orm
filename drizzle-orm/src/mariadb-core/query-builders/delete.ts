import { entityKind } from '~/entity.ts';
import { MySqlAsyncDeleteBase } from '~/mysql-core/async/delete.ts';
import type { MySqlAsyncRuntimeHKT } from '~/mysql-core/async/session.ts';
import type { MySqlColumn } from '~/mysql-core/columns/common.ts';
import type { MySqlDeleteConfig, MySqlDeleteHKTBase } from '~/mysql-core/query-builders/delete.ts';
import type { SelectedFieldsFlat, SelectedFieldsOrdered } from '~/mysql-core/query-builders/select.types.ts';
import type { MySqlQueryResultHKT } from '~/mysql-core/session.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';
import type { SelectResultFields } from '~/query-builders/select.types.ts';
import { type InferSelectModel, Table } from '~/table.ts';
import { applyMixins, type Assume, orderSelectedFields } from '~/utils.ts';
import type { MariaDbDialect } from '../dialect.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';
import { prepareReturning } from './returning.ts';
import { MariaDbRunnableQuery } from './runnable.ts';

export interface MariaDbDeleteConfig extends MySqlDeleteConfig {
	returning?: SelectedFieldsOrdered;
}

export interface MariaDbDeleteHKT extends MySqlDeleteHKTBase {
	runtime: MySqlAsyncRuntimeHKT;
	_type: MariaDbDeleteBase<
		Assume<this['table'], MySqlTable>,
		Assume<this['queryResult'], MySqlQueryResultHKT>,
		this['dynamic'],
		this['excludedMethods'],
		this['row']
	>;
}

export type AnyMariaDbDelete = MariaDbDeleteBase<any, any, any, any, any>;

/** A `delete` once it has a `returning` clause: it results in the rows of the clause */
export type MariaDbDeleteReturning<T extends AnyMariaDbDelete, TDynamic extends boolean, TRow> = TDynamic extends true
	? MariaDbDeleteBase<T['_']['table'], T['_']['queryResult'], true, never, TRow>
	: Omit<
		MariaDbDeleteBase<T['_']['table'], T['_']['queryResult'], false, T['_']['excludedMethods'] | 'returning', TRow>,
		T['_']['excludedMethods'] | 'returning'
	>;

export class MariaDbDeleteBase<
	TTable extends MySqlTable,
	TQueryResult extends MySqlQueryResultHKT,
	TDynamic extends boolean = false,
	TExcludedMethods extends string = never,
	TRow = never,
> extends MySqlAsyncDeleteBase<TTable, TQueryResult, TDynamic, TExcludedMethods, TRow> {
	static override readonly [entityKind]: string = 'MariaDbDelete';

	declare readonly _: {
		readonly hkt: MariaDbDeleteHKT;
		readonly table: TTable;
		readonly queryResult: TQueryResult;
		readonly dynamic: TDynamic;
		readonly excludedMethods: TExcludedMethods;
		readonly row: TRow;
	};

	declare protected config: MariaDbDeleteConfig;
	declare protected session: MariaDbSession<any, any>;
	declare protected dialect: MariaDbDialect;

	/**
	 * Adds a `returning` clause to the query.
	 *
	 * Calling this method will return the specified fields of the deleted rows. If no fields are specified, all
	 * fields will be returned.
	 *
	 * @example
	 * ```ts
	 * // Delete all cars with the green color and return all fields
	 * const deletedCars: Car[] = await db.delete(cars)
	 *   .where(eq(cars.color, 'green'))
	 *   .returning();
	 *
	 * // Delete all cars with the green color and return only their id and brand fields
	 * const deletedCarsIdsAndBrands: { id: number, brand: string }[] = await db.delete(cars)
	 *   .where(eq(cars.color, 'green'))
	 *   .returning({ id: cars.id, brand: cars.brand });
	 * ```
	 */
	returning(): MariaDbDeleteReturning<this, TDynamic, InferSelectModel<TTable>>;
	returning<TSelectedFields extends SelectedFieldsFlat>(
		fields: TSelectedFields,
	): MariaDbDeleteReturning<this, TDynamic, SelectResultFields<TSelectedFields>>;
	returning(fields: SelectedFieldsFlat = this.config.table[Table.Symbol.Columns]): unknown {
		this.config.returning = orderSelectedFields<MySqlColumn>(fields, undefined, this.dialect.codecs);
		return this;
	}

	/** @internal */
	override _prepare(): MariaDbPreparedQuery<any> {
		const { returning } = this.config;
		return returning
			? prepareReturning(this, this.session, this.dialect, returning)
			: super._prepare() as MariaDbPreparedQuery<any>;
	}
}

applyMixins(MariaDbDeleteBase, [MariaDbRunnableQuery]);
