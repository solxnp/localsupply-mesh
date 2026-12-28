// Site actions for GreenBox Works peer microsite.

export const GREENBOX_CATALOG = {
  vendor: "GreenBox Works",
  network: "greenbox_works",
  pickupDock: "GreenBox Print Press Loft, NE Alberta Arts Hub, Portland",
  material: "100% Post-Consumer FSC Recycled Kraft + Soy Ink",
  moq: 100,
  modes: {
    custom_die: {
      label: "Custom Die-Cut Gift Box + Soy-Ink Plate",
      unitPriceUsd: 1.05,
      setupFeeUsd: 25.0,
      readyDay: "Thursday 11:00"
    },
    eco_template_4: {
      label: "Eco-Template Die #4 (Fee Waived) + Soy-Ink Stamp",
      unitPriceUsd: 1.0,
      setupFeeUsd: 0.0,
      readyDay: "Thursday 10:00"
    }
  }
};

export function registerActions(actions) {
  actions.register({
    name: "get_packaging_catalog",
    description: "Return GreenBox Works recycled box specs, minimum order quantities, and die pricing options.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["*"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => ({ ok: true, ...GREENBOX_CATALOG })
  });

  actions.register({
    name: "quote_packaging_run",
    description: "Calculate a grounded quote for custom recycled kraft gift boxes.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["*"],
    inputSchema: {
      type: "object",
      properties: {
        quantity: { type: "integer", minimum: 100, maximum: 5000 },
        dieMode: { type: "string", enum: ["custom_die", "eco_template_4"] }
      },
      required: ["quantity"],
      additionalProperties: false
    },
    execute: ({ quantity, dieMode = "custom_die" }) => {
      const modeKey = dieMode === "eco_template_4" ? "eco_template_4" : "custom_die";
      const mode = GREENBOX_CATALOG.modes[modeKey];
      const subtotalUsd = Number((quantity * mode.unitPriceUsd + mode.setupFeeUsd).toFixed(2));
      const customTotal = Number((quantity * GREENBOX_CATALOG.modes.custom_die.unitPriceUsd + GREENBOX_CATALOG.modes.custom_die.setupFeeUsd).toFixed(2));
      return {
        ok: true,
        vendor: GREENBOX_CATALOG.vendor,
        quantity,
        dieMode: modeKey,
        modeLabel: mode.label,
        unitPriceUsd: mode.unitPriceUsd,
        setupFeeUsd: mode.setupFeeUsd,
        subtotalUsd,
        savingsVsCustomUsd: Number((customTotal - subtotalUsd).toFixed(2)),
        readyDay: mode.readyDay,
        requiresPrivateData: false
      };
    }
  });
}
