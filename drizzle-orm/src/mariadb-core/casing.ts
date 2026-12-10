import { mysqlViewWithCasing } from '~/mysql-core/view.ts';
import { type MariaDbSchema, mariadbSchema } from './schema.ts';
import { mariadbTableWithCasing } from './table.ts';

export const snakeCase = {
	table: mariadbTableWithCasing('snake_case'),
	view: mysqlViewWithCasing('snake_case'),
	schema: <T extends string>(name: T): MariaDbSchema<T> => {
		return mariadbSchema(name, 'snake_case');
	},
};

export const camelCase = {
	table: mariadbTableWithCasing('camelCase'),
	view: mysqlViewWithCasing('camelCase'),
	schema: <T extends string>(name: T): MariaDbSchema<T> => {
		return mariadbSchema(name, 'camelCase');
	},
};
