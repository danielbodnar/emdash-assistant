/** Shared fixtures for the endpoint tests. Not exported from the package. */
import { ROLE_LEVEL, type RoleName, type User } from "../types.ts";

export const makeUser = (role: RoleName, overrides: Partial<User> = {}): User => ({
	id: `user-${role}`,
	email: `${role}@example.test`,
	name: role,
	avatarUrl: null,
	role: ROLE_LEVEL[role],
	emailVerified: true,
	disabled: false,
	data: null,
	createdAt: new Date(0),
	updatedAt: new Date(0),
	...overrides,
});

export const ORIGIN = "https://site.example";

/** A function that records its calls. Works under bun test and Vitest alike. */
export type Spy<A extends unknown[], R> = ((...args: A) => R) & { calls: A[] };

export const spy = <A extends unknown[], R>(impl: (...args: A) => R): Spy<A, R> => {
	const calls: A[] = [];
	const fn = (...args: A): R => {
		calls.push(args);
		return impl(...args);
	};
	return Object.assign(fn, { calls });
};
