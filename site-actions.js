// Registers local site actions for the LocalSupply Mesh Buyer Hub.
// Follows Open Agentic Web MVP Profile 0.3 §1.2 & §3.1:
// - Read actions execute locally without altering external state.
// - Irreversible actions declare effect: "irreversible" so the browser runtime
//   enforces human confirmation before execution.

export const buyerStore = {
  shopName: "Harbor & Bean Cafe",
  city: "Portland, OR",
  defaultBudgetUsd: 600,
  targetDeadline: "Friday",
  requestedQuantity: 200,
  privateVault: {
    delivery_address: "742 Evergreen Terrace, Suite 2B, Portland, OR 97205",
    recipient_phone: "+1-503-555-0194",
    delivery_window: "Thursday 14:00-17:00",
    tax_id: "US-EIN-88-4029173",
    corporate_card_last4: "4242"
  },
  confirmedOrders: [],
  lastBudgetEvaluation: null
};

export function registerActions(actions) {
  actions.register({
    name: "get_buyer_state",
    description: "Read Harbor & Bean Cafe's procurement profile, default budget cap, target deadline, and confirmed purchase orders. Private vault fields (sly_data) are redacted from ordinary read outputs.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["*"],
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false
    },
    execute: () => ({
      ok: true,
      shopName: buyerStore.shopName,
      city: buyerStore.city,
      defaultBudgetUsd: buyerStore.defaultBudgetUsd,
      targetDeadline: buyerStore.targetDeadline,
      requestedQuantity: buyerStore.requestedQuantity,
      privateVaultFieldNames: Object.keys(buyerStore.privateVault),
      confirmedOrdersCount: buyerStore.confirmedOrders.length,
      latestOrder: buyerStore.confirmedOrders[buyerStore.confirmedOrders.length - 1] || null
    })
  });

  actions.register({
    name: "evaluate_bundle_budget",
    description: "Deterministically calculate combined supplier totals against a budget cap and return exact surplus or overrun amounts.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["*"],
    inputSchema: {
      type: "object",
      properties: {
        budgetCapUsd: { type: "number", minimum: 1 },
        roastcraftUsd: { type: "number", minimum: 0 },
        greenboxUsd: { type: "number", minimum: 0 },
        swiftbikeUsd: { type: "number", minimum: 0 }
      },
      required: ["budgetCapUsd", "roastcraftUsd", "greenboxUsd", "swiftbikeUsd"],
      additionalProperties: false
    },
    execute: ({ budgetCapUsd, roastcraftUsd, greenboxUsd, swiftbikeUsd }) => {
      const totalUsd = Number((roastcraftUsd + greenboxUsd + swiftbikeUsd).toFixed(2));
      const deltaUsd = Number((budgetCapUsd - totalUsd).toFixed(2));
      const withinBudget = totalUsd <= budgetCapUsd;
      const result = {
        ok: true,
        budgetCapUsd,
        breakdown: {
          roastcraft_studio: roastcraftUsd,
          greenbox_works: greenboxUsd,
          swiftbike_local: swiftbikeUsd
        },
        totalUsd,
        withinBudget,
        surplusUsd: withinBudget ? deltaUsd : 0,
        overrunUsd: withinBudget ? 0 : Math.abs(deltaUsd),
        recommendation: withinBudget
          ? `Bundle fits budget with $${deltaUsd.toFixed(2)} remaining. Ready for delivery consent and order confirmation.`
          : `Over budget by $${Math.abs(deltaUsd).toFixed(2)}. Negotiate co-op wholesale tier with RoastCraft Studio and die-fee waiver with GreenBox Works.`
      };
      buyerStore.lastBudgetEvaluation = result;
      return result;
    }
  });

  actions.register({
    name: "confirm_purchase_order",
    description: "Commit the negotiated multi-vendor purchase order and issue an auditable local receipt. Marked irreversible so the browser runtime enforces explicit user confirmation.",
    effect: "irreversible",
    availability: "local-only",
    inputSchema: {
      type: "object",
      properties: {
        quantity: { type: "integer", minimum: 1 },
        roastcraftUsd: { type: "number", minimum: 0 },
        greenboxUsd: { type: "number", minimum: 0 },
        swiftbikeUsd: { type: "number", minimum: 0 },
        totalUsd: { type: "number", minimum: 0 },
        deliveryDate: { type: "string", minLength: 2 },
        dispatchTrackingId: { type: "string", minLength: 2 }
      },
      required: [
        "quantity",
        "roastcraftUsd",
        "greenboxUsd",
        "swiftbikeUsd",
        "totalUsd",
        "deliveryDate",
        "dispatchTrackingId"
      ],
      additionalProperties: false
    },
    execute: (args) => {
      const expectedTotal = Number((args.roastcraftUsd + args.greenboxUsd + args.swiftbikeUsd).toFixed(2));
      if (Math.abs(expectedTotal - args.totalUsd) > 0.01) {
        return {
          ok: false,
          reason: `Total mismatch: line items sum to $${expectedTotal.toFixed(2)}, got $${args.totalUsd.toFixed(2)}.`
        };
      }
      const orderId = `PO-LSM-${Date.now().toString(36).toUpperCase().slice(-6)}`;
      const receipt = {
        ok: true,
        orderId,
        buyer: buyerStore.shopName,
        quantity: args.quantity,
        lineItems: [
          { vendor: "RoastCraft Studio", network: "roastcraft_studio", subtotalUsd: args.roastcraftUsd },
          { vendor: "GreenBox Works", network: "greenbox_works", subtotalUsd: args.greenboxUsd },
          { vendor: "SwiftBike Local", network: "swiftbike_local", subtotalUsd: args.swiftbikeUsd }
        ],
        totalUsd: expectedTotal,
        deliveryDate: args.deliveryDate,
        dispatchTrackingId: args.dispatchTrackingId,
        issuedAt: new Date().toISOString()
      };
      buyerStore.confirmedOrders.push(receipt);
      return receipt;
    }
  });
}
