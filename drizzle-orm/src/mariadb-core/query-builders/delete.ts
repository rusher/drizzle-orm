import { entityKind } from '~/entity.ts';
import { MySqlAsyncDeleteBase } from '~/mysql-core/async/delete.ts';
import { applyMixins } from '~/utils.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';
import { MariaDbRunnableQuery } from './runnable.ts';

export class MariaDbDeleteBase extends MySqlAsyncDeleteBase<any, any, any, any> {
	static override readonly [entityKind]: string = 'MariaDbDelete';

	declare protected session: MariaDbSession<any, any>;

	/** @internal */
	override _prepare(): MariaDbPreparedQuery<any> {
		return this.session.prepareQuery(this.dialect.sqlToQuery(this.getSQL()), 'raw', undefined, false);
	}
}

applyMixins(MariaDbDeleteBase, [MariaDbRunnableQuery]);
