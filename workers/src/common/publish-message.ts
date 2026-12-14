// Generic worker for every send task that only forwards data to another participant.
// It is configured by task headers in the BPMN model:
//   messageName              name of the Zeebe message to publish
//   correlationKeyVariable   variable whose value is the correlation key (omitted for message start events)
//   startMessage             "true" if the message starts a new process instance
//   variables                comma-separated list of variables sent with the message
//   generateBookingId        "true" to create a new bookingId before sending (new booking request)
import { client, log, worker } from "../util.js";

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 1296).toString(36).toUpperCase()}`;
}

export function registerPublishMessage() {
  worker("messages", "publish-message", async (vars, headers, job) => {
    const out: Record<string, unknown> = {};
    if (headers.generateBookingId === "true") out.bookingId = newId("BK");
    const all = { ...vars, ...out };

    const payload: Record<string, unknown> = {};
    for (const name of (headers.variables ?? "").split(",").map((v) => v.trim()).filter(Boolean)) {
      if (all[name] !== undefined) payload[name] = all[name];
    }
    const isStart = headers.startMessage === "true";
    const key = isStart ? "" : String(all[headers.correlationKeyVariable ?? ""] ?? "");
    if (!isStart && !key) throw new Error(`No correlation key for message ${headers.messageName}`);

    await client.publishMessage({
      name: headers.messageName!,
      correlationKey: key,
      variables: payload,
      timeToLive: 60 * 60_000,
    });
    log("messages", `${job.elementId}: sent ${headers.messageName}${key ? ` [${key}]` : ""}`);
    return out;
  });
}
