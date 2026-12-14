# Verification report (R2)

Models:
- Initial model: `smart_campus_initial.bpmn`
- Checked model: `smart_campus_checked.bpmn`

## 1. Method

The initial model was analysed on three levels.

1. **Structural correctness and modelling guidelines**: automatic, with `verification/structural_check.py`
   (dangling nodes, reachability, implicit splits/merges, mixed gateways, unlabelled decisions,
   message flows without sender or receiver, unconnected data stores, naming).
2. **Behavioural properties**: manual token-game analysis of the collaboration against the
   properties seen in the course:
   - safeness (at most one token on each sequence flow);
   - soundness: option to complete, proper completion, no dead activities;
   - message handling: messages that are sent but never consumed (the difference between
     soundness and message-disregarding soundness).
3. **Data flow correctness**: missing data, unnecessary data, lost updates, checked on the data
   stores (Booking calendar, Campus map).

Run the structural check with:

```
python3 verification/structural_check.py smart_campus_initial.bpmn
python3 verification/structural_check.py smart_campus_checked.bpmn
```

## 2. Results on the initial model

### 2.1 Automatic structural check

| Code | Finding |
|------|---------|
| N2 | Unnamed start event in sub-process *Room preparation* |
| N2 | Unnamed start and end events in sub-process *Robot cleaning job* |

No dangling nodes, unreachable elements, implicit merges/splits, mixed gateways or unmatched
message flows were found.

### 2.2 Anomalies found by analysis

| ID | Property | Where | Problem | Fix in the checked model |
|----|----------|-------|---------|--------------------------|
| A1 | Option to complete | Lecturer *Choose alternative room* / Office event-based gateway | The Office waits for the lecturer's answer about the alternative rooms with no deadline. If the lecturer never completes the user task, the Office instance never completes and the alternative rooms stay blocked. Formally the task always completes, but this cannot be assumed for a human. | Interrupting timer boundary event *Choice deadline expired* on the user task. When it fires, the lecturer process declines the alternatives automatically (an XOR merge before *Decline alternatives*). The Office always receives an answer. |
| A2 | Soundness with messages (unconsumed messages) | Office event sub-process *Booking cancellation* | *Cancel room preparation* is always sent to the Cleaning Service and to Building Management, even when no cleaning order and no air monitoring request has been sent yet (cancellation during the route check, or when no cleaning was possible). These messages have no receiving process instance and are never consumed. | XOR gateway *Preparation started?*: the cancellation is sent only if the preparation was actually started. |
| A3 | Communication completeness | Found object flow (Lecturer / Office) | A lecturer who does not want the object ends the process without answering. The Office learns this only after the 2-day timer and keeps the object waiting for nothing. | The lecturer always sends an answer (yes/no). The Office catches *Answer received* and decides with the gateway *Will collect?*. The timer remains for the no-answer case. |
| A4 | Semantic completeness | Cleaning Service, *Robot failure* / *Job timeout* | After a failure or a lost connection the robot is left where it is and nobody is told it needs maintenance. | XOR merge of the two boundary events, then *Recall robot and request maintenance*, then the human fallback. |
| A5 | Data flow: missing data | *Compute available time window* | The task needs the end of the previous booking in the same room, but it reads no data. | Data input from *Booking calendar*. |
| A6 | Data flow: missing data | *Register object and identify lecturer of previous booking* | The previous lecturer comes from the calendar, but no data is read. | Data input from *Booking calendar*. |
| A7 | Data flow: missing write | *Release room slot* | The task changes the calendar but no data output is modelled. Without it, the model does not show that a cancelled slot becomes free again. | Data output to *Booking calendar*. |
| A8 | Guidelines (naming) | Sub-process start/end events | See 2.1. | *Preparation started*, *Job started*, *Room cleaned*. |

Several references to the same data store are used (one global `dataStore` per store) to avoid
long association lines across the diagram.

## 3. Results on the checked model

- Structural check: **0 issues**.
- **Safeness**: the only parallel split/join pair (*Room preparation*: cleaning and air
  treatment) is balanced. All loops (alternative room choice, booking modification) close
  through XOR merges. No path can put two tokens on the same sequence flow.
- **Option to complete**: every waiting point on a human now has a deadline (choice of the
  alternative room, answer about a found object). Every path in the Cleaning Service ends with
  *Notify cleaning completed*. Every air-treatment path in Building Management ends with
  *Send air treatment result*. So the Office waits in *Room preparation* always end.
- **Proper completion**: cancellations are interrupting (event sub-processes and boundary
  events), so no activity is left running when an instance completes. The parallel join waits
  for both branches.
- **No dead activities**: every activity is executed in at least one scenario:

| Scenario | Activities covered |
|----------|--------------------|
| Room free, robot cleans, air good | main path of all four pools |
| Room busy, alternatives proposed and accepted / declined / deadline expired | alternative-room branches |
| Room busy, no alternatives | *Notify booking rejected* |
| Not enough time for any program | *Mark room as not cleaned* |
| No robot route / no robot available / robot failure / timeout | human fallback, *Recall robot and request maintenance* |
| Air still bad after recirculation | UV branch, *Report air quality warning* |
| Object found during cleaning (collected / not collected / no answer) | found object flows |
| Cancellation or modification before / after the preparation started | event sub-processes, *Preparation started?* |

- **Data flow**: every data store access needed by the tasks is now modelled. No lost
  updates: the calendar is written by *Register booking* and *Release room slot*, which never
  run concurrently for the same booking (the release is in an interrupting event sub-process).

## 4. Residual issues (accepted)

| ID | Issue | Why it is accepted |
|----|-------|--------------------|
| R1 | Race between the lecturer's cancellation and the Office's *Notify preparation outcome*: if they happen at the same time, one of the two messages is not consumed. | Removing it would need an extra confirmation protocol. In Camunda unconsumed messages expire after their time-to-live, so no instance is blocked. |
| R2 | A cancellation can reach the Cleaning Service after its instance has already completed (cleaning done, air treatment still running). The message is not consumed. | Same as R1. The cancellation is harmless and the Building Management part is still stopped. |
| R3 | The Office waits for the cleaning and air results with no timeout. | It relies on the partners always replying, which holds for every path of the Cleaning Service and Building Management models (see section 3). |
| R4 | The Office process is large (more than 50 elements), above the size suggested by the modelling guidelines. | It is split into a sub-process and an event sub-process. Call activities would add complexity to the Camunda deployment. |
