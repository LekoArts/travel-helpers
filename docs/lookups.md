# Adding an outside lookup

Put every provider answer on the shared path, `cachedJson()` in `src/lib/travel/lookup.ts`.

1. Define a zod schema. Check the answer before it is stored or used.
2. Give the cache key a version, such as `v2:details:${id}`. A new shape needs a new version so an old payload is never read as the new one.
3. Add a daily cap to `DAILY_LIMITS` in `src/lib/cache.ts`, and a monthly one with `monthlyCap` if the free plan counts by month. Add a readable name to `LOOKS_UP` in `src/lib/travel/errors.ts`.
4. Set a cache lifetime that fits how fast the fact changes.
5. Use `cachedJsonOrNull()` only when "not found" is a normal answer. Other failures stay `LookupError`s with a reason code.
6. If the key is optional, answer `not-configured` and make no request.
7. Record one real answer as a readable fixture. Stub `fetch` with it. Unit tests never reach the network; `src/test/setup.ts` enforces this.

`src/lib/travel/places.ts` and `foreign-office.ts` are working examples.

`src/lib/travel/countries.ts` keeps its own bulk store for failure cooldown, stale retention and atomic list replacement, though each page still goes through `fetchJson()`. Do not copy that store design into a single-answer provider.
