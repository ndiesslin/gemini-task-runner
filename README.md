# Gemini Task Runner

The Gemini Task Runner is a foundation for task orchestration and execution, designed to manage complex workflows through a series of structured phases: Design, Plan, Execute, and Validate.

## Architecture

The system is composed of several key components:

- **Runner** (`src/runner.ts`): The main orchestrator that manages the task lifecycle and coordinates between phases.
- **PhaseManager** (`src/phase-manager.ts`): Handles the logic for transitions between phases and dispatches agents.
- **StateStore** (`src/state-store.ts`): Manages the persistence of the task state to a JSON file, allowing for resuming tasks.
- **WorkerPool** (`src/worker-pool.ts`): Enables concurrent execution of independent sub-tasks during the Execute phase.
- **AgentDispatcher** (`src/agent-dispatcher.ts`): Interfaces with the `gemini` CLI to run specific agent roles with defined prompts.

## Installation

1. Clone the repository.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Build the project:
   ```bash
   npm run build
   ```

## Usage

### Starting a Task

To start a new task, use the `/runner:start` command:

```bash
/runner:start "Your task description here"
```

This command initializes a new task state and begins the Design phase.

### Resuming a Task

The runner automatically saves state to a file (e.g., `state.json`). If a task is interrupted, it can be resumed by the `Runner` by loading the existing state file.

## Phases

1.  **Design**: The **Architect** agent analyzes the user request and creates a high-level design.
2.  **Plan**: The **Planner** agent takes the design and breaks it down into actionable sub-tasks.
3.  **Execute**: The **Coder** agents (managed by the `WorkerPool`) execute the sub-tasks concurrently.
4.  **Validate**: The **Tester** agent verifies the final output against the original requirements.

## Defining New Agent Roles and Prompts

To define a new agent role:
1.  Create a new prompt file in the `prompts/` directory (e.g., `prompts/new-role.md`).
2.  Update the `PhaseManager` or create a new phase that uses the `dispatchAgent` function with the new role name and prompt file.

Example of `dispatchAgent` usage:
```typescript
dispatchAgent('NewRole', 'prompts/new-role.md', ['context-file.txt']);
```

## Commands

- `/runner:start <prompt>`: Starts a new task with the provided prompt. Defined in `commands/runner.toml`.
