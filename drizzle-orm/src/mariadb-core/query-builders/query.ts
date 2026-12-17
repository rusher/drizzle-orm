import { entityKind } from '~/entity.ts';
import { MySqlAsyncRelationalQuery } from '~/mysql-core/async/query.ts';
import { applyMixins } from '~/utils.ts';
import { queriesDates } from '../dates.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';
import { MariaDbRunnableQuery } from './runnable.ts';

export class MariaDbRelationalQuery<TResult> extends MySqlAsyncRelationalQuery<TResult> {
	static override readonly [entityKind]: string = 'MariaDbRelationalQueryV2';

	declare protected session: MariaDbSession;

	/** @internal */
	override _prepare(): MariaDbPreparedQuery<any> {
		const { query, builtQuery } = this._toSQL();
		const mapper = this.mapper ??= this.dialect.mapperGenerators.relationalRows({
			isFirst: this.mode === 'first',
			parseJson: false,
			// Relations are JSON values, a driver may return them as text
			parseJsonIfString: true,
			rootJsonMappers: false,
			arrayModeRoot: true,
			selection: query.selection,
		});

		return this.session.prepareQuery(builtQuery, 'arrays', mapper, queriesDates(query.selection));
	}
}

applyMixins(MariaDbRelationalQuery, [MariaDbRunnableQuery]);
