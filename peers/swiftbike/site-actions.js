// Site actions for SwiftBike Local peer microsite.
// Quoting is public; reserving a dispatch slot requires explicitly approved sly_data fields.

export const SWIFTBIKE_RATES = {
  vendor: "SwiftBike Local",
  network: "swiftbike_local",
  fleet: "Zero-Emission Electric Cargo Trikes (Portland Metro)",
  baseRelayUsd: 34.0,
  perExtraStopUsd: 8.0,
  weightTierOver20KgUsd: 6.0,
  guaranteedWindow: "Thursday 14:00-17:00",
  requiredPrivateFieldsForDispatch: [
    "delivery_address",
    "recipient_phone",
    "delivery_window"
  ]
};

export function registerActions(actions) {
  actions.register({
    name: "get_courier_rates",
    description: "Return SwiftBike Local cargo e-bike relay rate schedule and available delivery windows.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["*"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => ({ ok: true, ...SWIFTBIKE_RATES })
  });

  actions.register({
    name: "quote_relay_delivery",
    description: "Calculate a zero-emission multi-stop local courier quote without requiring private address data.",
    effect: "read",
    availability: "bridge",
    callerOrigins: ["*"],
    inputSchema: {
      type: "object",
      properties: {
        stops: { type: "integer", minimum: 1, maximum: 5 },
        weightKg: { type: "number", minimum: 1, maximum: 100 }
      },
      required: ["stops", "weightKg"],
      additionalProperties: false
    },
    execute: ({ stops, weightKg }) => {
      const extraStops = Math.max(0, stops - 1);
      const heavyFee = weightKg > 20 ? SWIFTBIKE_RATES.weightTierOver20KgUsd : 0;
      const subtotalUsd = Number((SWIFTBIKE_RATES.baseRelayUsd + extraStops * SWIFTBIKE_RATES.perExtraStopUsd + heavyFee).toFixed(2));
      return {
        ok: true,
        vendor: SWIFTBIKE_RATES.vendor,
        stops,
        weightKg,
        subtotalUsd,
        guaranteedWindow: SWIFTBIKE_RATES.guaranteedWindow,
        co2SavedKg: Number((weightKg * 0.14).toFixed(1)),
        requiresPrivateDataForQuote: false,
        requiresPrivateDataForDispatch: SWIFTBIKE_RATES.requiredPrivateFieldsForDispatch
      };
    }
  });

  actions.register({
    name: "reserve_dispatch_slot",
    description: "Reserve a consolidated Thursday afternoon delivery slot using explicitly authorized sly_data fields.",
    effect: "irreversible",
    availability: "top-level",
    callerOrigins: ["*"],
    slyData: {
      reads: ["delivery_address", "recipient_phone", "delivery_window"],
      writes: ["dispatch_tracking_id"]
    },
    inputSchema: {
      type: "object",
      properties: {
        stops: { type: "integer", minimum: 1, maximum: 5 },
        weightKg: { type: "number", minimum: 1, maximum: 100 }
      },
      required: ["stops", "weightKg"],
      additionalProperties: false
    },
    execute: ({ stops, weightKg }, slyData = {}) => {
      const missing = SWIFTBIKE_RATES.requiredPrivateFieldsForDispatch.filter((k) => !slyData[k]);
      if (missing.length > 0) {
        return {
          ok: false,
          reason: `Private context denied or missing required sly_data fields: ${missing.join(", ")}`
        };
      }
      const trackingId = `SBK-PDX-${Math.floor(100000 + Math.random() * 899999)}`;
      return {
        ok: true,
        vendor: SWIFTBIKE_RATES.vendor,
        status: "dispatched_scheduled",
        stops,
        weightKg,
        deliveryWindow: slyData.delivery_window,
        destinationMasked: `${String(slyData.delivery_address).slice(0, 18)}...`,
        receivedSlyDataKeys: Object.keys(slyData),
        slyDataOut: {
          dispatch_tracking_id: trackingId
        },
        dispatchTrackingId: trackingId
      };
    }
  });
}
