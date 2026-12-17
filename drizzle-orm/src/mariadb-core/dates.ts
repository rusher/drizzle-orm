import { is } from '~/entity.ts';
import { MySqlCustomColumn } from '~/mysql-core/columns/custom.ts';
import type { SelectedFieldsOrdered } from '~/mysql-core/query-builders/select.types.ts';
import type { BuildRelationalQueryResult } from '~/relations.ts';

/** What a column tells about the dates of a selection: `false` when one of them has to be read as text */
function columnDates(column: { codec?: string | undefined }): boolean | undefined {
	switch (column.codec) {
		case 'date':
		case 'datetime':
		case 'timestamp':
			return true;
		case 'date:string':
		case 'datetime:string':
		case 'timestamp:string':
			// The text of the server, which holds more digits than a `Date`
			return false;
		default:
			// A custom type may be one of the server's date types, read by its own function
			return is(column, MySqlCustomColumn) ? false : undefined;
	}
}

/**
 * @internal
 * Whether a client may read the dates of the rows of a selection as `Date`, built from the date and time in UTC as
 * the codecs of these types build them from text: every field is a column, at least one of them a `date`,
 * `datetime` or `timestamp` read as a `Date`, and none is read as text. A field with no column behind it is read as
 * the client sends it, which is text for a date. JSON does not count: it is text either way
 */
export function selectsDates(fields: SelectedFieldsOrdered): boolean {
	let dates = false;
	for (let i = 0; i < fields.length; i++) {
		const field = fields[i]!;
		// A JSON object or array is text, where a date is text too
		if (field.fieldType === 'JsonObject' || field.fieldType === 'JsonArray') continue;
		if (field.fieldType === 'Subquery' && (field.selection !== undefined || field.element !== undefined)) continue;

		const { column, codecOverride } = field;
		if (column === undefined || codecOverride !== undefined) return false;

		const read = columnDates(column);
		if (read === false) return false;
		if (read) dates = true;
	}

	return dates;
}

/** @internal The same for the fields of the table of a relational query. Its relations are JSON, where a date is text */
export function queriesDates(selection: BuildRelationalQueryResult['selection']): boolean {
	let dates = false;
	for (let i = 0; i < selection.length; i++) {
		const item = selection[i]!;
		if (item.selection !== undefined) continue;
		if (item.fieldType !== 'Column') return false;

		const read = columnDates(item.field);
		if (read === false) return false;
		if (read) dates = true;
	}

	return dates;
}
