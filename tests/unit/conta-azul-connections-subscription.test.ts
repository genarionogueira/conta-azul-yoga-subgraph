import { describe, expect, it } from "vitest";
import { GraphQLError } from "graphql";
import { WORKER_JWT_SUBJECT } from "../../src/lib/auth/worker-auth.js";
import { WORKER_CONTEXT_TENANT_ID } from "../../src/lib/auth/tenant-context.js";
import { contaAzulConnectionsUpdatedSubscription } from "../../src/schema/auth/resolvers/Subscription/contaAzulConnectionsUpdated.js";

describe("contaAzulConnectionsUpdated subscription resolver", () => {
  it("GivenWorkerAuth_WhenSubscribe_ThenForbidden", () => {
    expect(() =>
      contaAzulConnectionsUpdatedSubscription({}, {}, {
        authClaims: { sub: WORKER_JWT_SUBJECT },
        tenantId: WORKER_CONTEXT_TENANT_ID,
      } as never),
    ).toThrow(GraphQLError);
  });

  it("GivenUserAuth_WhenSubscribe_ThenReturnsAsyncIterable", () => {
    const result = contaAzulConnectionsUpdatedSubscription({}, {}, {
      authClaims: { sub: "user-1" },
      tenantId: "dev-tenant",
    } as never);

    expect(result[Symbol.asyncIterator]).toBeDefined();
  });
});
