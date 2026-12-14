# Smart Services on a University Campus

Project for the **Business Process Management** course, MSc in Computer Science, University of Camerino (Prof. Barbara Re, Dr. Alessandro Marcelletti).

**Team:** Mattia Brizi, Cristina Di Girolamo

A lecturer books a classroom. The campus then prepares the room before the lesson:
- a cleaning robot is sent at the right time, with a route that depends on buildings, floors and elevators;
- the cleaning program is shortened when lessons are consecutive;
- the air is treated with UV recirculation when it is poor.

When something goes wrong (building closed, no robot, robot failure), a human operator takes over. The lecturer can cancel or modify the booking at any time, and objects forgotten in the room are returned to their owner or moved to lost and found.

The full scenario (in Italian) is in [`exam_description`](exam_description).

## Requirements

| Requirement | Where |
|---|---|
| **R1** At least 3 pools with a human, a robot and a software system | 5 pools: *Lecturer* (human), *Room Booking Office* (software platform), *Cleaning Robot* (robot), *Cleaning Service* (fleet manager software and human cleaning operators), *Building Management* (access control, sensors and UV module) |
| **R2** Modelling, verification, initial and checked versions | [`smart_campus_initial.bpmn`](smart_campus_initial.bpmn), [`smart_campus_checked.bpmn`](smart_campus_checked.bpmn), [`verification/`](verification/) |
| **R3** Execution on Camunda with software, robots and external services | [`camunda/`](camunda/) (executable model, DMN, forms) and [`workers/`](workers/) (job workers) |
| **R4** Flexibility and spatial dimension | Alternative rooms, consecutive lessons, access restrictions and alternative routes, human fallback, robot failure and timeout, cancellation and modification, air treatment. The campus map (sites, buildings, floors, elevators, distances) is in [`workers/src/campus.ts`](workers/src/campus.ts) |

## Repository structure

```
├── exam_description                 scenario description (Italian)
├── smart_campus_initial.bpmn        initial model
├── smart_campus_checked.bpmn        model after verification
├── verification/
│   ├── structural_check.py          automatic structural checks on a BPMN file
│   ├── verification_report.md       anomalies found in the initial model and how they were fixed
│   └── execution_tests.md           results of the scenarios executed on Camunda
├── camunda/                         resources deployed on Camunda
│   ├── smart_campus_executable.bpmn checked model + Camunda configuration
│   ├── cleaning_program.dmn         decision table: STANDARD / SHORT / NONE cleaning program
│   └── forms/                       forms of the user tasks
├── workers/                         TypeScript job workers (simulated software, robots and sensors)
│   ├── .env                         Camunda address and simulation settings
│   └── src/
│       ├── index.ts                 starts all the workers
│       ├── deploy.ts                deploys the files in camunda/
│       ├── start-booking.ts         starts a booking from the command line
│       ├── scenarios.ts             runs and checks all the scenarios automatically
│       ├── util.ts                  Camunda client and worker helper
│       ├── campus.ts                campus map, robots, cleaning times
│       ├── common/                  generic worker that sends messages between pools
│       ├── office/                  Room Booking Office: calendar, availability, alternatives, timing
│       ├── cleaning/                Cleaning Service: fleet manager (robot status, assignment, recall, cancellation)
│       ├── robot/                   Cleaning Robot: travel, cleaning, failures, return to base
│       └── building/                Building Management: access, robot route, air quality, UV
└── prima_bozza/                     first drafts (not used)
```

## How it works

Each pool is a separate process on Camunda. The pools communicate with messages that carry the booking id as correlation key, so many bookings can run at the same time.

Multi-instance:
- *Lecturer* and *Cleaning Robot* are multi-instance pools (participant multiplicity): there are many lecturers and many robots. In Camunda every booking starts its own Lecturer instance, and every cleaning job starts its own Cleaning Robot instance.
- *Check candidate room availability* (Office) is a parallel multi-instance task, run once for each candidate room of the site when the requested room is busy.
- *Check robot status* (Cleaning Service) is a parallel multi-instance task, run once for each robot of the site before the best robot is assigned.

| Element in the model | Executed by |
|---|---|
| User task (booking request, choice of an alternative room, manual cleaning, ...) | a person in **Tasklist**, with a Camunda form |
| Service, send and script task | a **job worker** in `workers/` (same approach as the course lab: `createJobWorker` from `@camunda8/orchestration-cluster-api`) |
| Business rule task *Select cleaning program* | Camunda, with the DMN table `CleaningProgramDecision` |
| Timers (robot departure, UV stop, deadlines) | Camunda |

Robots and sensors are simulated. A robot "travels" and "cleans" by waiting, and a sensor returns a CO2 value computed from the attendance of the previous lesson.

Time is compressed: one simulated minute lasts `SECONDS_PER_SIM_MINUTE` real seconds (default 1). For example, a lesson booked 90 minutes from now is prepared in about 80 seconds.

The Office computes everything backwards from the lesson start:
- when the room must be ready (10 minutes before the lesson);
- how much time is available;
- when the robot must leave;
- when the UV recirculation must stop.

## Running the project

Prerequisites:
- Camunda 8 Run running on `http://localhost:8080`;
- Node.js 22 or later.

From the `workers/` folder:

```bash
npm install          # first time only
npm run deploy       # deploy the model, the DMN and the forms (again after every change)
npm run workers      # start the workers and keep this terminal open
```

In a second terminal, start a booking:

```bash
npm run start-booking -- --room A1-201 --in 40
```

Then:
1. Open **Tasklist** (http://localhost:8080/tasklist) and submit the *Fill in booking request* task, which is already filled in.
2. Complete the other user tasks as they appear.
3. Follow the five processes in **Operate** (http://localhost:8080/operate).
4. The workers terminal logs what each participant does.

Options of `start-booking`:

| Option | Meaning | Default |
|---|---|---|
| `--room` | `A1-001`, `A1-101`, `A1-102`, `A1-201`, `A2-001`, `A2-101` (site A), `B1-001`, `B1-101` (site B) | `A1-001` |
| `--in` | minutes from now to the start of the lesson | `90` |
| `--duration` | lesson length in minutes | `90` |
| `--attendees` | expected attendees | `30` |
| `--sim` | events to simulate, comma separated (see below) | none |
| `--auto` | also submit the booking form | off |

Events that can be simulated with `--sim`: `elevatorOutOfOrder`, `corridorClosed`, `buildingClosed`, `noRobotAvailable`, `robotFailure`, `robotTimeout`, `objectFound`, `poorAir`, `airStillPoor`.

When the workers start, the booking calendar already contains three lessons, so that some variants happen without flags:
- **A1-101** is busy now, so you get alternative rooms;
- **A1-102** becomes free in 15 minutes, so a lesson right after it gets the short program;
- **A1-201** has just hosted a crowded lesson, so its air is poor and the UV recirculation starts.

Examples:

```bash
npm run start-booking -- --room A1-101 --in 30                      # room busy: choose an alternative
npm run start-booking -- --room B1-001 --in 40 --sim robotFailure   # robot breaks down: manual cleaning task
npm run start-booking -- --room A2-101 --in 40 --sim objectFound    # forgotten object: answer as the lecturer
```

### Automatic test of all the scenarios

```bash
npm run scenarios
```

This command runs the 16 scenarios of [`verification/execution_tests.md`](verification/execution_tests.md) in parallel. It starts its own workers, so stop `npm run workers` first. The script completes the user tasks itself and, at the end, checks in Camunda which elements each process instance went through. It prints PASS or FAIL for each scenario.

### Structural verification of a model

```bash
python3 verification/structural_check.py smart_campus_checked.bpmn
```
