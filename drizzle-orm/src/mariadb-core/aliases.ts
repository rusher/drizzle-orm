import { mysqlEnum } from '~/mysql-core/columns/enum.ts';
import { mysqlView } from '~/mysql-core/view.ts';

/** MariaDB's `enum` is MySQL's */
export const mariadbEnum = mysqlEnum;

/** A view of MariaDB is declared as one of MySQL */
export const mariadbView = mysqlView;
