// Tests for ./audit-actions.ts.
//
// It checks the helpers against made-up maps and route lists. The shipped
// `../routes/audit-coverage.test.ts` checks the project's real map against the routes
// its api serves.

import { describe, expect, it } from "vitest";
import {
  actionsOfArea,
  adminWriteRoutes,
  areaOfAction,
  auditAreas,
  defineAuditActions,
  labelOfAction,
  labelOfArea,
  staleActions,
  targetOfAction,
  unauditedRoutes,
} from "./audit-actions";

const payment = {
  "payment.refund.create": {
    area: "payments",
    route: "POST /admin/payment/payments/:id/refunds",
    target: "payment",
  },
  "payment.review.confirm": {
    area: "payments",
    route: "POST /admin/payment/payments/:id/review",
    target: "payment",
  },
  "payment.review.reject": {
    area: "payments",
    route: "POST /admin/payment/payments/:id/review",
    target: "payment",
  },
} as const;

const members = {
  "member.remove": {
    area: "members",
    areaLabel: "Team",
    label: "Removed a member",
    route: "DELETE /admin/members/:id",
    target: "member",
  },
} as const;

const actions = defineAuditActions({ actions: [payment, members, {}] });

describe(defineAuditActions, () => {
  it("merges every module's map into one", () => {
    expect(Object.keys(actions).toSorted()).toStrictEqual([
      "member.remove",
      "payment.refund.create",
      "payment.review.confirm",
      "payment.review.reject",
    ]);
  });

  it("is empty with no map registered", () => {
    expect(defineAuditActions({ actions: [] })).toStrictEqual({});
  });

  it("throws on an action two maps both name", () => {
    expect(() => defineAuditActions({ actions: [members, members] })).toThrow(
      /"member\.remove"/
    );
  });

  it("freezes the merged map", () => {
    expect(Object.isFrozen(actions)).toBeTruthy();
  });
});

describe(actionsOfArea, () => {
  it("answers the actions of one area", () => {
    expect(actionsOfArea("payments", actions)).toStrictEqual([
      "payment.refund.create",
      "payment.review.confirm",
      "payment.review.reject",
    ]);
    expect(actionsOfArea("widgets", actions)).toStrictEqual([]);
  });
});

describe("areaOfAction and targetOfAction", () => {
  it("answer the area and target of a known action", () => {
    expect(areaOfAction("member.remove", actions)).toBe("members");
    expect(targetOfAction("payment.refund.create", actions)).toBe("payment");
  });

  it("answer null for an action no map names, prototype keys included", () => {
    expect(areaOfAction("widget.polish", actions)).toBeNull();
    expect(areaOfAction("toString", actions)).toBeNull();
    expect(targetOfAction("constructor", actions)).toBeNull();
  });
});

describe(adminWriteRoutes, () => {
  it("keeps the admin write methods once each, sorted", () => {
    expect(
      adminWriteRoutes([
        { method: "POST", path: "/admin/orders" },
        { method: "POST", path: "/admin/orders" },
        { method: "DELETE", path: "/admin/members/:id" },
        { method: "PATCH", path: "/admin/members/:id" },
        { method: "PUT", path: "/admin/flags/:key" },
        { method: "GET", path: "/admin/orders" },
        { method: "ALL", path: "/admin/orders" },
        { method: "PATCH", path: "/me/profile" },
        { method: "PUT", path: "/administrator/x" },
      ])
    ).toStrictEqual([
      "DELETE /admin/members/:id",
      "PATCH /admin/members/:id",
      "POST /admin/orders",
      "PUT /admin/flags/:key",
    ]);
  });

  it("leaves out Better Auth's own handler under /admin/auth/", () => {
    expect(
      adminWriteRoutes([
        { method: "POST", path: "/admin/auth/sign-in/email" },
        { method: "POST", path: "/admin/auth/organization/create" },
      ])
    ).toStrictEqual([]);
  });
});

describe(unauditedRoutes, () => {
  it("answers the admin write routes no action names", () => {
    expect(
      unauditedRoutes(
        [
          { method: "POST", path: "/admin/payment/payments/:id/review" },
          { method: "DELETE", path: "/admin/members/:id" },
          { method: "PUT", path: "/admin/widgets/:id" },
        ],
        actions
      )
    ).toStrictEqual(["PUT /admin/widgets/:id"]);
  });
});

describe(staleActions, () => {
  it("answers the actions whose route the api does not serve", () => {
    expect(
      staleActions(
        [
          { method: "POST", path: "/admin/payment/payments/:id/review" },
          { method: "POST", path: "/admin/payment/payments/:id/refunds" },
        ],
        actions
      )
    ).toStrictEqual(["member.remove"]);
  });
});

describe("labelOfAction, labelOfArea and auditAreas", () => {
  it("answer an action's words, or its key without any", () => {
    expect(labelOfAction("member.remove", actions)).toBe("Removed a member");
    expect(labelOfAction("payment.refund.create", actions)).toBe(
      "payment.refund.create"
    );
    expect(labelOfAction("toString", actions)).toBe("toString");
  });

  it("answer an area's words, or the area capitalized without any", () => {
    expect(labelOfArea("members", actions)).toBe("Team");
    expect(labelOfArea("payments", actions)).toBe("Payments");
  });

  it("list every area once, in registry order", () => {
    expect(auditAreas(actions)).toStrictEqual([
      { id: "payments", label: "Payments" },
      { id: "members", label: "Team" },
    ]);
  });
});
