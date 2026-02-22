import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as path from 'path';
import { Runner } from '../src/runner';
import { TaskState } from '../src/types';
import { execSync } from 'child_process';

// Mock child_process.execSync
vi.mock('child_process', () => ({
  execSync: vi.fn()
}));

describe('Gemini-Task-Runner E2E', () => {
  const projectRoot = path.resolve(__dirname, '..');
  const stateFilePath = path.join(projectRoot, 'tests', 'test-state.json');

  beforeEach(async () => {
    // Clean up state file before each test
    try {
      await fs.unlink(stateFilePath);
    } catch (error) {
      // Ignore if file doesn't exist
    }
  });

  afterEach(async () => {
    // Clean up state file after each test
    try {
      await fs.unlink(stateFilePath);
    } catch (error) {
      // Ignore if file doesn't exist
    }
  });

  it('should execute a complete multi-agent workflow successfully', async () => {
    const initialState: TaskState = {
      taskId: 'test-task-123',
      status: 'in_progress',
      currentPhase: 'Design',
      phases: {},
      subtasks: []
    };

    // Mock successful agent outputs for each phase
    const mockOutputs = {
      Architect: JSON.stringify({
        status: 'success',
        taskReport: 'Architectural design for hello world function.',
        downstreamContext: {
          interfaces: ['helloWorld()'],
          patterns: ['Simple function'],
          integrationPoints: [],
          assumptions: ['Node.js environment'],
          warnings: []
        }
      }),
      Planner: JSON.stringify({
        status: 'success',
        taskReport: 'Plan to create hello world function.\n\n```json\n[\n  { "id": "subtask-1", "role": "Coder", "status": "pending", "dependsOn": [], "description": "Create hello world function" }\n]\n```',
        downstreamContext: {
          interfaces: [],
          patterns: [],
          integrationPoints: [],
          assumptions: [],
          warnings: []
        }
      }),
      Coder: JSON.stringify({
        status: 'success',
        taskReport: 'Created hello world function.',
        downstreamContext: {
          interfaces: [],
          patterns: [],
          integrationPoints: [],
          assumptions: [],
          warnings: []
        }
      }),
      Tester: JSON.stringify({
        status: 'success',
        taskReport: 'Verified hello world function.',
        downstreamContext: {
          interfaces: [],
          patterns: [],
          integrationPoints: [],
          assumptions: [],
          warnings: []
        }
      })
    };

    (execSync as any).mockImplementation((command: string) => {
      if (command.includes('# Role: Architect')) {
        return JSON.stringify({ response: mockOutputs.Architect });
      }
      if (command.includes('# Role: Planner')) {
        return JSON.stringify({ response: mockOutputs.Planner });
      }
      if (command.includes('# Role: Coder')) {
        return JSON.stringify({ response: mockOutputs.Coder });
      }
      if (command.includes('# Role: Tester')) {
        return JSON.stringify({ response: mockOutputs.Tester });
      }
      return JSON.stringify({ response: JSON.stringify({ status: 'failure', taskReport: 'Unknown agent' }) });
    });

    const runner = new Runner(stateFilePath, projectRoot);
    await runner.start(initialState);

    // Verify state file exists and has correct content
    const stateData = await fs.readFile(stateFilePath, 'utf-8');
    const finalState = JSON.parse(stateData) as TaskState;

    expect(finalState.status).toBe('completed');
    expect(finalState.phases['Design'].status).toBe('completed');
    expect(finalState.phases['Plan'].status).toBe('completed');
    expect(finalState.phases['Execute'].status).toBe('completed');
    expect(finalState.phases['Validate'].status).toBe('completed');
    
    expect(finalState.phases['Design'].output.taskReport).toContain('Architectural design');
    expect(finalState.phases['Plan'].output.taskReport).toContain('Plan to create');
    expect(finalState.phases['Execute'].output.taskReport).toContain('All subtasks completed successfully');
    expect(finalState.phases['Validate'].output.taskReport).toContain('Verified hello world function');
  });

  it('should resume a task from a saved state', async () => {
    const savedState: TaskState = {
      taskId: 'resume-task-456',
      status: 'in_progress',
      currentPhase: 'Plan',
      phases: {
        Design: {
          name: 'Design',
          status: 'completed',
          output: {
            status: 'success',
            taskReport: 'Architectural design',
            downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
          },
          errors: []
        }
      },
      subtasks: []
    };

    await fs.writeFile(stateFilePath, JSON.stringify(savedState), 'utf-8');

    const mockOutputs = {
      Planner: JSON.stringify({
        status: 'success',
        taskReport: 'Plan to create hello world function.\n\n```json\n[\n  { "id": "subtask-1", "role": "Coder", "status": "pending", "dependsOn": [], "description": "Create hello world function" }\n]\n```',
        downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
      }),
      Coder: JSON.stringify({
        status: 'success',
        taskReport: 'Created hello world function.',
        downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
      }),
      Tester: JSON.stringify({
        status: 'success',
        taskReport: 'Verified hello world function.',
        downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
      })
    };

    (execSync as any).mockImplementation((command: string) => {
      if (command.includes('# Role: Planner')) {
        return JSON.stringify({ response: mockOutputs.Planner });
      }
      if (command.includes('# Role: Coder')) {
        return JSON.stringify({ response: mockOutputs.Coder });
      }
      if (command.includes('# Role: Tester')) {
        return JSON.stringify({ response: mockOutputs.Tester });
      }
      return JSON.stringify({ response: JSON.stringify({ status: 'failure', taskReport: 'Unknown agent' }) });
    });

    const runner = new Runner(stateFilePath, projectRoot);
    await runner.resume();

    const stateData = await fs.readFile(stateFilePath, 'utf-8');
    const finalState = JSON.parse(stateData) as TaskState;

    expect(finalState.status).toBe('completed');
    expect(finalState.phases['Design'].status).toBe('completed');
    expect(finalState.phases['Plan'].status).toBe('completed');
    expect(finalState.phases['Execute'].status).toBe('completed');
    expect(finalState.phases['Validate'].status).toBe('completed');
    
    // Ensure Design was not re-run (mock for Architect was not called)
    expect(execSync).not.toHaveBeenCalledWith(expect.stringContaining('# Role: Architect'));
  });

  it('should handle phase failure correctly', async () => {
    const initialState: TaskState = {
      taskId: 'fail-task-789',
      status: 'in_progress',
      currentPhase: 'Design',
      phases: {},
      subtasks: []
    };

    (execSync as any).mockImplementation((command: string) => {
      if (command.includes('# Role: Architect')) {
        return JSON.stringify({
          response: JSON.stringify({
            status: 'failure',
            taskReport: 'Architectural design failed.',
            downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
          })
        });
      }
      return JSON.stringify({ response: JSON.stringify({ status: 'success', taskReport: 'Success' }) });
    });

    const runner = new Runner(stateFilePath, projectRoot);
    
    await expect(runner.start(initialState)).rejects.toThrow('Phase Design failed: Architectural design failed.');

    const stateData = await fs.readFile(stateFilePath, 'utf-8');
    const finalState = JSON.parse(stateData) as TaskState;

    expect(finalState.status).toBe('failed');
    
    // The state synchronization bug has been fixed, so the phase status should now be correctly 'failed'.
    expect(finalState.phases['Design'].status).toBe('failed'); 
  });
});
