import { DrizzleError } from '~/errors.ts';
import type { MySqlColumn } from '~/mysql-core/columns/common.ts';
import type { SelectedFieldsFlat, SelectedFieldsOrdered } from '~/mysql-core/query-builders/select.types.ts';
import type { SQL } from '~/sql/sql.ts';
import { orderSelectedFields } from '~/utils.ts';
import type { MariaDbDialect } from '../dialect.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';

/** @internal The fields of a `returning` clause, each with the codec that decodes it. A clause has a field */
export function orderReturning(fields: SelectedFieldsFlat, dialect: MariaDbDialect): SelectedFieldsOrdered {
	const returning = orderSelectedFields<MySqlColumn>(fields, undefined, dialect.codecs);
	if (returning.length === 0) throw new DrizzleError({ message: '`returning()` needs at least one field' });

	return returning;
}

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
