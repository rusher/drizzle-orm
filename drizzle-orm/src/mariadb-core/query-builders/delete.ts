import { entityKind } from '~/entity.ts';
import { MySqlAsyncDeleteBase } from '~/mysql-core/async/delete.ts';
import { applyMixins } from '~/utils.ts';
import { MariaDbRunnableQuery } from './runnable.ts';

export class MariaDbDeleteBase extends MySqlAsyncDeleteBase<any, any, any, any> {
	static override readonly [entityKind]: string = 'MariaDbDelete';
}

applyMixins(MariaDbDeleteBase, [MariaDbRunnableQuery]);
