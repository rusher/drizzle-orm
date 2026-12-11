import { entityKind, is } from '~/entity.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';

/**
 * @internal
 * `prepare`, `execute` and `iterator` of the MariaDB builders, mixed into them (`applyMixins`) over the ones of the
 * MySQL builders: SQL depends on the server version, which has to be known before the query is built
 */
export abstract class MariaDbRunnableQuery {
	static readonly [entityKind]: string = 'MariaDbRunnableQuery';
	static [Symbol.hasInstance](value: unknown): boolean {
		return is(value, this);
	}

	declare protected session: MariaDbSession<any, any>;

	abstract _prepare(): MariaDbPreparedQuery<any>;

	/** A query prepared explicitly is prepared on the server, and built for the server version known by then */
	prepare(): unknown {
		const prepared = this._prepare();
		prepared.serverSide = true;
		return prepared;
	}

	execute(placeholderValues?: Record<string, unknown>): unknown {
		const pending = this.session.ensureServerVersion();
		if (!pending) return this._prepare().execute(placeholderValues);

		return pending.then(() => this._prepare().execute(placeholderValues));
	}

	/** The iterator of the prepared query itself once the server version is known: a row goes through one generator */
	iterator(placeholderValues?: Record<string, unknown>): AsyncGenerator<unknown> {
		const pending = this.session.ensureServerVersion();
		return pending ? this.iteratorOnceReady(pending, placeholderValues) : this._prepare().iterator(placeholderValues);
	}

	private async *iteratorOnceReady(
		pending: Promise<void>,
		placeholderValues?: Record<string, unknown>,
	): AsyncGenerator<unknown> {
		await pending;
		yield* this._prepare().iterator(placeholderValues);
	}
}
