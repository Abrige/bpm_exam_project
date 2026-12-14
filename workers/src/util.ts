import createCamundaClient from "@camunda8/orchestration-cluster-api";

export const client = createCamundaClient();

/** Real seconds that one simulated minute lasts. */
export const SECONDS_PER_SIM_MINUTE = Number(process.env.SECONDS_PER_SIM_MINUTE ?? "1");
export const CHOICE_DEADLINE = process.env.CHOICE_DEADLINE ?? "PT2M";
export const OBJECT_ANSWER_DEADLINE = process.env.OBJECT_ANSWER_DEADLINE ?? "PT2M";

/** Flags used to trigger the flexibility scenarios (passed as process variable `simulate`). */
export interface Simulate {
  elevatorOutOfOrder?: boolean;
  corridorClosed?: boolean;
  buildingClosed?: boolean;
  noRobotAvailable?: boolean;
  robotFailure?: boolean;
  robotTimeout?: boolean;
  objectFound?: boolean;
  poorAir?: boolean;
  airStillPoor?: boolean;
}

export function sim(vars: any): Simulate {
  return (vars?.simulate ?? {}) as Simulate;
}

/** Real milliseconds corresponding to a number of simulated minutes. */
export function simMinutesToMs(minutes: number): number {
  return Math.max(0, minutes) * SECONDS_PER_SIM_MINUTE * 1000;
}

/** ISO date-time `minutes` simulated minutes from now. */
export function inSimMinutes(minutes: number): string {
  return new Date(Date.now() + simMinutesToMs(minutes)).toISOString();
}

/** ISO 8601 duration for a number of real seconds. */
export function isoSeconds(seconds: number): string {
  return `PT${Math.ceil(seconds)}S`;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

export function log(org: string, msg: string) {
  const time = new Date().toLocaleTimeString("it-IT");
  console.log(`${time} [${org}] ${msg}`);
}

type Handler = (vars: any, headers: Record<string, string>, job: any) => Promise<Record<string, unknown> | void> | Record<string, unknown> | void;

/**
 * Registers a job worker. The handler returns the variables to complete the job with.
 * A thrown BpmnError is reported as a BPMN error (caught by error boundary events).
 */
export function worker(org: string, jobType: string, handler: Handler, jobTimeoutMs = 10 * 60_000) {
  return client.createJobWorker({
    jobType,
    maxParallelJobs: 20,
    jobTimeoutMs,
    pollIntervalMs: 200,
    autoStart: true,
    jobHandler: async (job: any) => {
      try {
        const result = await handler(job.variables, (job.customHeaders ?? {}) as Record<string, string>, job);
        return await job.complete(result ?? {});
      } catch (e) {
        if (String((e as Error)?.message ?? e).includes("NOT_FOUND")) {
          // the activity was interrupted meanwhile (cancellation, recall, timeout): nothing to do
          log(org, `${jobType}: job no longer active (activity interrupted)`);
          return job.ignore();
        }
        if (e instanceof IgnoreJob) {
          log(org, `${jobType}: no answer sent (${e.message})`);
          return job.ignore();
        }
        if (e instanceof BpmnError) {
          log(org, `${jobType}: BPMN error ${e.code} (${e.message})`);
          return await job.error({ errorCode: e.code, errorMessage: e.message });
        }
        const msg = e instanceof Error ? e.message : String(e);
        log(org, `${jobType}: FAILED - ${msg}`);
        return await job.fail({ errorMessage: msg, retries: (job.retries ?? 1) - 1 });
      }
    },
  });
}

export class BpmnError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/** Thrown by a handler that deliberately never answers (simulates a lost connection). */
export class IgnoreJob extends Error {}
