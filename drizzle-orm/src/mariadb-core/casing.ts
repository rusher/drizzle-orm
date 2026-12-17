import { type MariaDbSchema, mariadbSchema } from './schema.ts';
import { mariadbTableWithCasing } from './table.ts';
import { mariadbViewWithSchema } from './view.ts';

export const snakeCase = {
	table: mariadbTableWithCasing('snake_case'),
	view: mariadbViewWithSchema(undefined, 'snake_case'),
	schema: <T extends string>(name: T): MariaDbSchema<T> => {
		return mariadbSchema(name, 'snake_case');
	},
};

export const camelCase = {
	table: mariadbTableWithCasing('camelCase'),
	view: mariadbViewWithSchema(undefined, 'camelCase'),
	schema: <T extends string>(name: T): MariaDbSchema<T> => {
		return mariadbSchema(name, 'camelCase');
	},
};
