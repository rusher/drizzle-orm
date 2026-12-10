import type { SelectedFieldsOrdered } from '~/mysql-core/query-builders/select.types.ts';
import type { SQL } from '~/sql/sql.ts';
import type { MariaDbDialect } from '../dialect.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';

/** @internal The rows of a `returning` clause, decoded as the rows of a `select` are */
export function prepareReturning(
	builder: { getSQL(): SQL },
	session: MariaDbSession<any, any>,
	dialect: MariaDbDialect,
	returning: SelectedFieldsOrdered,
): MariaDbPreparedQuery<any> {
	return session.prepareQuery(
		dialect.sqlToQuery(builder.getSQL()),
		'arrays',
		dialect.mapperGenerators.rows(returning, undefined),
	);
}
