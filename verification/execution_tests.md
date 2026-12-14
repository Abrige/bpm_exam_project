# Execution tests on Camunda 8

The executable model (`camunda/smart_campus_executable.bpmn`, with `cleaning_program.dmn` and the forms in `camunda/forms/`) was deployed on a local Camunda 8 Run (gateway 8.10.4) and executed with the job workers in `workers/`.

## How the tests were run

`npm run scenarios` (in `workers/`) starts the job workers and 15 booking scenarios in parallel. The human participants (lecturer, office staff, cleaning operator) are played by the script, which completes their user tasks. When every process instance has ended, the script reads from Camunda the BPMN elements completed by each instance and compares them with the expected path.

The same scenarios can be reproduced by hand: start the workers with `npm run workers`, start a booking with `npm run start-booking -- --room <room> --in <minutes> --sim <flags>`, complete the user tasks in Tasklist and follow the instances in Operate.

Simulation settings for the test run: 1 simulated minute = 0.5 s, alternative-room choice deadline 15 s, found-object answer deadline 20 s.

## Results (2026-12-14): 15/15 passed, no incidents

| # | Scenario | Path checked | Result |
|---|----------|--------------|--------|
| S01 | Room free; crowded previous lesson | standard program, robot cleans, CO2 high → UV on/off before the lesson, room READY | PASS |
| S02 | Requested room busy | alternatives in the same site offered, lecturer chooses one; robot finds an object, lecturer will not collect it → lost and found | PASS |
| S03 | Requested room busy | lecturer declines the alternatives → request withdrawn in both pools | PASS |
| S04 | Requested room busy | lecturer does not answer → choice deadline timer → request withdrawn | PASS |
| S05 | No room large enough in the site | booking rejected | PASS |
| S06 | Consecutive lessons | DMN selects the SHORT program | PASS |
| S07 | Not even time for the short program | DMN returns NONE → room marked NOT_CLEANED, lecturer informed | PASS |
| S08 | Elevator out of order; object found | alternative elevator (route ALTERNATIVE); previous lecturer collects the object → hand-over | PASS |
| S09 | Building closed to robots; air still poor after UV | no robot route → human operator; air warning reported | PASS |
| S10 | No robot available in the site | human operator | PASS |
| S11 | Corridor closed | longer route (route ALTERNATIVE), robot cleans | PASS |
| S12 | Lecturer cancels while the robot waits to leave | slot released, preparation cancelled in the cleaning and building pools (event sub-processes) | PASS |
| S13 | Lecturer modifies the booking; object found, no answer | old booking cancelled, new booking prepared; answer deadline timer → lost and found | PASS |
| S14 | Robot breaks down while cleaning | ROBOT_FAILURE error boundary → robot recalled, maintenance requested → human operator | PASS |
| S15 | Robot loses connection | job timeout timer → robot recalled → human operator | PASS |

Every process instance of every scenario (lecturer, office, cleaning, building, found-object instances) reached an end event.

## Not covered and observations

- **Cancellation before the preparation starts** (`ES_started` = no, `ES_endNoPrep`): the preparation starts a few milliseconds after the booking is confirmed, and the lecturer can only cancel after the confirmation. This branch therefore cannot be reached reliably in a test; it protects against the race described as R1 in `verification_report.md`.
- **Late answer about a found object** (S13): when the lecturer answers after the office deadline, the lecturer instance ends normally, but the answer message finds no waiting office instance and expires after its time-to-live (1 hour). This does not block any process.
