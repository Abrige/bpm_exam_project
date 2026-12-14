// Starts all the job workers of the smart campus project.
import { registerBuildingWorkers } from "./building/building.js";
import { registerCleaningWorkers } from "./cleaning/cleaning.js";
import { registerPublishMessage } from "./common/publish-message.js";
import { registerOfficeWorkers } from "./office/office.js";
import { registerRobotWorkers } from "./robot/robot.js";
import { client, SECONDS_PER_SIM_MINUTE } from "./util.js";

const topology = await client.getTopology();
console.log(`Connected to Camunda ${topology.gatewayVersion} (${topology.brokers?.length ?? 0} broker)`);
console.log(`Simulation: 1 simulated minute = ${SECONDS_PER_SIM_MINUTE} s`);

registerPublishMessage();
registerOfficeWorkers();
registerCleaningWorkers();
registerRobotWorkers();
registerBuildingWorkers();

console.log("Workers are running. Press Ctrl+C to stop.");
process.on("SIGINT", () => process.exit(0));
