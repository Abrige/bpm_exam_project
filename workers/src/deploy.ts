// Deploys the executable model, the DMN decision and the forms to Camunda.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { client } from "./util.js";

const dir = new URL("../../camunda/", import.meta.url).pathname;
const files = [
  join(dir, "smart_campus_executable.bpmn"),
  join(dir, "cleaning_program.dmn"),
  ...readdirSync(join(dir, "forms")).filter((f) => f.endsWith(".form")).map((f) => join(dir, "forms", f)),
];

const result: any = await client.deployResourcesFromFiles(files);
console.log(`Deployment ${result.deploymentKey}`);
for (const p of result.processes ?? []) console.log(`  process  ${p.processDefinitionId} v${p.processDefinitionVersion}`);
for (const d of result.decisions ?? []) console.log(`  decision ${d.decisionDefinitionId} v${d.version}`);
for (const f of result.forms ?? []) console.log(`  form     ${f.formId} v${f.version}`);
