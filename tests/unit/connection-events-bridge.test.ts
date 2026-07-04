import { describe, expect, it } from "vitest";
import {
  getConnectionEventBuffer,
  resetConnectionEventsForTests,
} from "../../src/lib/credentials/connection-events/index.js";
import { subscribeConnectionEvents } from "../../src/lib/credentials/connection-events/subscription-bridge.js";

describe("subscribeConnectionEvents", () => {
  it("GivenSubscriberAppends_WhenSubscriptionActive_ThenYieldsConnection", async () => {
    resetConnectionEventsForTests();
    const buffer = getConnectionEventBuffer();
    const iterator = subscribeConnectionEvents("dev-tenant");

    const nextPromise = iterator.next();
    buffer.append("dev-tenant", {
      connectionId: "conn-1",
      storeId: "store-1",
      name: "Store One",
      status: "ACTIVE",
      connectedAt: "2026-01-01T00:00:00.000Z",
      disconnectedAt: null,
      isConnected: true,
    });

    const result = await nextPromise;
    expect(result.value?.storeId).toBe("store-1");

    await iterator.return?.(undefined);
  });

  it("GivenWrongTenant_WhenSubscribe_ThenYieldsNothing", async () => {
    resetConnectionEventsForTests();
    const buffer = getConnectionEventBuffer();
    const iterator = subscribeConnectionEvents("dev-tenant");

    const pending = iterator.next();
    buffer.append("other-tenant", {
      connectionId: "conn-1",
      storeId: "store-1",
      name: "Store One",
      status: "ACTIVE",
      connectedAt: null,
      disconnectedAt: null,
      isConnected: true,
    });

    const result = await Promise.race([
      pending,
      new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 50)),
    ]);
    expect(result).toBe("timeout");

    void iterator.return(undefined);
  });
});
