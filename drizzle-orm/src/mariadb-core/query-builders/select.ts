import { entityKind } from '~/entity.ts';
import { MySqlAsyncSelectBase } from '~/mysql-core/async/select.ts';
import { applyMixins } from '~/utils.ts';
import { MariaDbRunnableQuery } from './runnable.ts';

export class MariaDbSelectBase extends MySqlAsyncSelectBase<any, any, any, any, any, any, any, any> {
	static override readonly [entityKind]: string = 'MariaDbSelect';
}

applyMixins(MariaDbSelectBase, [MariaDbRunnableQuery]);
