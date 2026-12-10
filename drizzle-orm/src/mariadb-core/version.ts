import { DrizzleError } from '~/errors.ts';

/** Version of a MariaDB Community server */
export interface MariaDbVersion {
	readonly major: number;
	readonly minor: number;
	readonly patch: number;
}

/**
 * Oldest MariaDB version the dialect generates SQL for: the lowest long-term release still maintained.
 * It is also the version assumed until the server's own is known
 */
export const MARIADB_MINIMUM_VERSION: MariaDbVersion = { major: 10, minor: 11, patch: 0 };

/**
 * MariaDB version each version-dependent feature was added in.
 * Every decision that depends on the server version goes through this table
 */
export const mariadbCapabilities = {
	/** `with ... update` and `with ... delete` */
	cteInUpdateDelete: { major: 12, minor: 3, patch: 1 },
	/** `update ... returning` and `old_value()` */
	updateReturning: { major: 13, minor: 0, patch: 1 },
} as const satisfies Record<string, MariaDbVersion>;

export type MariaDbCapability = keyof typeof mariadbCapabilities;

/**
 * Parses a MariaDB version: `11.8.2`, `11.8`, or what the server reports (`11.8.2-MariaDB-ubu2404`,
 * `5.5.5-10.11.6-MariaDB`)
 */
export function parseMariaDbVersion(version: string | MariaDbVersion): MariaDbVersion {
	if (typeof version !== 'string') return version;

	// MariaDB 10 servers prefix their version with a fake MySQL one for old replication clients
	const match = /^(?:5\.5\.5-)?(\d+)\.(\d+)(?:\.(\d+))?/.exec(version.trim());
	if (!match) {
		throw new DrizzleError({ message: `Invalid MariaDB version "${version}": expected a version like "11.8.2"` });
	}

	return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3] ?? 0) };
}

export function isMariaDbVersionAtLeast(version: MariaDbVersion, minimum: MariaDbVersion): boolean {
	if (version.major !== minimum.major) return version.major > minimum.major;
	if (version.minor !== minimum.minor) return version.minor > minimum.minor;
	return version.patch >= minimum.patch;
}

export function formatMariaDbVersion({ major, minor, patch }: MariaDbVersion): string {
	return `${major}.${minor}.${patch}`;
}
