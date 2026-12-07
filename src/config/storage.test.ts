import { describe, expect, test } from "bun:test";
import { PluginStorageRepository, type RouteContext, type StorageCollection } from "emdash";
import type { EmDashDb } from "../settings/access.ts";
import { CONFIG_COLLECTIONS, isPortError, type ConfigCollection } from "../types.ts";
import { collectionIndexes, dbStorage, routeStorage } from "./storage.ts";

const NAMES = Object.keys(CONFIG_COLLECTIONS) as ConfigCollection[];

const stubCollection = (name: string) => ({ name }) as unknown as StorageCollection<unknown>;

describe("routeStorage", () => {
	test("picks the four declared collections", () => {
		const declared = Object.fromEntries(NAMES.map((name) => [name, stubCollection(name)]));
		const storage = routeStorage({
			...declared,
			other: stubCollection("other"),
		} as RouteContext["storage"]);
		expect(Object.keys(storage).toSorted()).toEqual(NAMES.toSorted());
		for (const name of NAMES)
			expect(storage[name]).toBe(declared[name] as StorageCollection<unknown>);
	});

	test("a missing collection is unavailable", () => {
		const partial = { mcpServers: stubCollection("mcpServers") } as RouteContext["storage"];
		try {
			routeStorage(partial);
			throw new Error("expected a refusal");
		} catch (error) {
			expect(isPortError(error) && error.code).toBe("unavailable");
		}
	});
});

describe("dbStorage", () => {
	// A database that fails when touched: queries on unindexed fields are
	// refused before EmDash reaches it, indexed ones get as far as the database.
	const db = new Proxy(
		{},
		{
			get: () => () => {
				throw new Error("database reached");
			},
		},
	) as unknown as EmDashDb;

	test("builds a PluginStorageRepository per collection", () => {
		const storage = dbStorage(db);
		for (const name of NAMES) expect(storage[name]).toBeInstanceOf(PluginStorageRepository);
	});

	test("declares every index and unique index of each collection", async () => {
		const storage = dbStorage(db);
		for (const name of NAMES) {
			for (const field of collectionIndexes(name)) {
				await expect(storage[name].query({ where: { [field]: "x" } })).rejects.toThrow(
					"database reached",
				);
			}
			await expect(storage[name].query({ where: { undeclared: "x" } })).rejects.toThrow(
				"non-indexed field",
			);
		}
	});

	test("collectionIndexes lists indexes then unique indexes", () => {
		expect(collectionIndexes("presets")).toEqual(["bundleId", "enabled", "command"]);
		expect(collectionIndexes("bundles")).toEqual(["enabled", "name"]);
	});
});
