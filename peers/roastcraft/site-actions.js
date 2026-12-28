// Site actions for RoastCraft Studio peer microsite.
// Strictly read-only public quoting; requires zero buyer sly_data.

export const ROASTCRAFT_CATALOG = {
  vendor: "RoastCraft Studio",
  network: "roastcraft_studio",
  pickupDock: "RoastCraft Roastery Bay 3, SE Industrial District, Portland",
  sku: "ETH-YIRG-100G-ECO",
  productName: "Ethiopia Yirgacheffe 100g Compostable Valve Pouch",
  stockAvailable: 450,
  tiers: {
    standard: {
      label: "Standard Retail Wholesale",
      minQty: 50,
      unitPriceUsd: 1.95,
      readyDay: "Wednesday 15:00"
    },
    coop_batch: {
      label: "Community Roaster Co-op Batch (Tuesday Roast)",
      minQty: 150,
      unitPriceUsd: 1.65,
      readyDay: "Wednesday 17:00"
    }
  }
};

export function registerActions(actions) {
  actions.register({
    name: "get_roastery_catalog",
    description: "Return RoastCraft Studio's current eco-pouch coffee inventory, wholesale tiers, and roasting lead times.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["*"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => ({ ok: true, ...ROASTCRAFT_CATALOG })
  });

  actions.register({
    name: "quote_coffee_order",
    description: "Calculate a grounded quote for eco-friendly 100g single-origin coffee pouches.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["*"],
    inputSchema: {
      type: "object",
      properties: {
        quantity: { type: "integer", minimum: 1, maximum: 450 },
        tier: { type: "string", enum: ["standard", "coop_batch"] }
      },
      required: ["quantity"],
      additionalProperties: false
    },
    execute: ({ quantity, tier = "standard" }) => {
      const selectedKey = tier === "coop_batch" && quantity >= 150 ? "coop_batch" : "standard";
      const tierInfo = ROASTCRAFT_CATALOG.tiers[selectedKey];
      const subtotalUsd = Number((quantity * tierInfo.unitPriceUsd).toFixed(2));
      const standardTotal = Number((quantity * ROASTCRAFT_CATALOG.tiers.standard.unitPriceUsd).toFixed(2));
      return {
        ok: true,
        vendor: ROASTCRAFT_CATALOG.vendor,
        sku: ROASTCRAFT_CATALOG.sku,
        quantity,
        tier: selectedKey,
        tierLabel: tierInfo.label,
        unitPriceUsd: tierInfo.unitPriceUsd,
        subtotalUsd,
        savingsVsStandardUsd: Number((standardTotal - subtotalUsd).toFixed(2)),
        readyDay: tierInfo.readyDay,
        requiresPrivateData: false
      };
    }
  });
}
