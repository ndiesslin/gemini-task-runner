import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as path from 'path';
import { Runner } from '../src/runner';
import { TaskState } from '../src/types';
import { spawn } from 'child_process';
import { EventEmitter } from 'events';

// Mock child_process.spawn
vi.mock('child_process', () => ({
  spawn: vi.fn()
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
    vi.clearAllMocks();
  });

  afterEach(async () => {
    // Clean up state file after each test
    try {
      await fs.unlink(stateFilePath);
    } catch (error) {
      // Ignore if file doesn't exist
    }
  });

  const createMockChildProcess = (stdoutData: string) => {
    const mockChild: any = new EventEmitter();
    mockChild.stdin = {
      write: vi.fn(),
      end: vi.fn()
    };
    mockChild.stdout = new EventEmitter();
    mockChild.stderr = new EventEmitter();
    
    // Simulate async execution
    setImmediate(() => {
      mockChild.stdout.emit('data', Buffer.from(stdoutData));
      mockChild.emit('close', 0);
    });

    return mockChild;
  };

  it('should execute a complete multi-agent workflow successfully', async () => {
    const initialState: TaskState = {
      taskId: 'test-task-123',
      task: 'Create a hello world function',
      status: 'designing',
      currentPhase: 'Design',
      phases: {},
      subtasks: [],
      history: [],
      retryCounts: {},
      reviewIterations: 0
    };

    // Mock successful agent outputs for each phase
    const mockResponses = {
      Architect: JSON.stringify({
        response: JSON.stringify({
          status: 'success',
          taskReport: 'Architectural design for hello world function.',
          downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
        })
      }),
      Planner: JSON.stringify({
        response: JSON.stringify({
          status: 'success',
          taskReport: JSON.stringify([
            { "id": "1", "role": "Coder", "dependsOn": [], "description": "Create hello world function" }
          ]),
          downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
        })
      }),
      Coder: JSON.stringify({
        response: JSON.stringify({
          status: 'success',
          taskReport: 'Created hello world function.',
          downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
        })
      }),
      Reviewer: JSON.stringify({
        response: JSON.stringify({
          status: 'success',
          taskReport: 'Implementation looks good.',
          downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
        })
      }),
      Tester: JSON.stringify({
        response: JSON.stringify({
          status: 'success',
          taskReport: 'Verified hello world function.',
          downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
        })
      })
    };

    let callCount = 0;
    (spawn as any).mockImplementation(() => {
        const responses = [
            mockResponses.Architect, 
            mockResponses.Planner, 
            mockResponses.Coder, 
            mockResponses.Reviewer, 
            mockResponses.Tester
        ];
        return createMockChildProcess(responses[callCount++]);
    });

    const runner = new Runner(stateFilePath, projectRoot);
    await runner.start(initialState);

    const stateData = await fs.readFile(stateFilePath, 'utf-8');
    const finalState = JSON.parse(stateData) as TaskState;

    expect(finalState.status).toBe('completed');
    expect(finalState.phases['Design'].status).toBe('completed');
    expect(finalState.phases['Plan'].status).toBe('completed');
    expect(finalState.phases['Execute'].status).toBe('completed');
    expect(finalState.phases['Review'].status).toBe('completed');
    expect(finalState.phases['Validate'].status).toBe('completed');
  });

  it('should resume a task from a saved state', async () => {
    const savedState: TaskState = {
      taskId: 'resume-task-456',
      task: 'Resume me',
      status: 'planning',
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
      subtasks: [],
      history: [],
      retryCounts: {},
      reviewIterations: 0
    };

    await fs.writeFile(stateFilePath, JSON.stringify(savedState), 'utf-8');

    const mockResponses = [
        JSON.stringify({ response: JSON.stringify({ status: 'success', taskReport: JSON.stringify([{"id":"1", "role":"Coder", "description":"test", "dependsOn":[]}]) }) }),
        JSON.stringify({ response: JSON.stringify({ status: 'success', taskReport: 'Coded' }) }),
        JSON.stringify({ response: JSON.stringify({ status: 'success', taskReport: 'Reviewed' }) }),
        JSON.stringify({ response: JSON.stringify({ status: 'success', taskReport: 'Validated' }) })
    ];

    let callCount = 0;
    (spawn as any).mockImplementation(() => createMockChildProcess(mockResponses[callCount++]));

    const runner = new Runner(stateFilePath, projectRoot);
    await runner.resume();

    const stateData = await fs.readFile(stateFilePath, 'utf-8');
    const finalState = JSON.parse(stateData) as TaskState;

    expect(finalState.status).toBe('completed');
    expect(finalState.phases['Plan'].status).toBe('completed');
    expect(finalState.phases['Execute'].status).toBe('completed');
    expect(finalState.phases['Review'].status).toBe('completed');
    expect(finalState.phases['Validate'].status).toBe('completed');
  });

  it('should handle phase failure and retry correctly', async () => {
    const initialState: TaskState = {
      taskId: 'fail-task-789',
      task: 'Fail then success',
      status: 'designing',
      currentPhase: 'Design',
      phases: {},
      subtasks: [],
      history: [],
      retryCounts: {},
      reviewIterations: 0
    };

    // First call fails, second succeeds
    const mockResponses = [
        JSON.stringify({ response: JSON.stringify({ status: 'failure', taskReport: 'Failed design' }) }),
        JSON.stringify({ response: JSON.stringify({ status: 'success', taskReport: 'Successful design' }) }),
        // ... fill for other phases to finish the task
        JSON.stringify({ response: JSON.stringify({ status: 'success', taskReport: JSON.stringify([{"id":"1", "role":"Coder", "description":"test", "dependsOn":[]}]) }) }),
        JSON.stringify({ response: JSON.stringify({ status: 'success', taskReport: 'Coded' }) }),
        JSON.stringify({ response: JSON.stringify({ status: 'success', taskReport: 'Reviewed' }) }),
        JSON.stringify({ response: JSON.stringify({ status: 'success', taskReport: 'Validated' }) })
    ];

    let callCount = 0;
    (spawn as any).mockImplementation(() => createMockChildProcess(mockResponses[callCount++]));

    const runner = new Runner(stateFilePath, projectRoot);
    
    // We expect it to succeed eventually due to retry
    await runner.start(initialState);

    const stateData = await fs.readFile(stateFilePath, 'utf-8');
    const finalState = JSON.parse(stateData) as TaskState;

    expect(finalState.status).toBe('completed');
    expect(finalState.phases['Design'].status).toBe('completed');
    expect(spawn).toHaveBeenCalledTimes(6); // 2 for Design (1 fail, 1 success) + 4 for other phases
  }, 15000);
});
