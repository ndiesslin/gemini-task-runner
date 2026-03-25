import { Runner } from './runner';
import { TaskState } from './types';
import * as path from 'path';

export * from './types';
export * from './state-store';
export * from './agent-dispatcher';
export * from './worker-pool';
export * from './phase-manager';
export * from './runner';

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  const prompt = args[1];

  const parseMaxConcurrent = (argv: string[]): number | undefined => {
    const idx = argv.indexOf('--max-concurrent');
    if (idx === -1) return undefined;
    const raw = argv[idx + 1];
    if (!raw) {
      throw new Error('Missing value for --max-concurrent');
    }
    const value = Number(raw);
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`Invalid --max-concurrent value: ${raw}. Expected a positive integer.`);
    }
    return value;
  };

  const projectRoot = process.cwd();
  const stateFilePath = path.join(projectRoot, '.task-state.json');
  const maxConcurrent = parseMaxConcurrent(args) ?? 3;
  
  const runner = new Runner(stateFilePath, projectRoot, maxConcurrent);

  if (command === 'start' && prompt) {
    console.log(`Starting task: ${prompt}`);
    const initialState: TaskState = {
      taskId: Date.now().toString(),
      task: prompt,
      status: 'designing',
      currentPhase: 'Design',
      phases: {
        'Design': { name: 'Design', status: 'pending', errors: [] },
        'Plan': { name: 'Plan', status: 'pending', errors: [] },
        'Execute': { name: 'Execute', status: 'pending', errors: [] },
        'Review': { name: 'Review', status: 'pending', errors: [] },
        'Validate': { name: 'Validate', status: 'pending', errors: [] }
      },
      subtasks: [],
      history: [{ timestamp: Date.now(), state: 'designing', event: 'Task started' }],
      retryCounts: {},
      reviewIterations: 0
    };
    await runner.start(initialState);
    console.log('Task completed successfully.');
  } else if (command === 'resume') {
    console.log('Resuming task...');
    await runner.resume();
    console.log('Task resumed and completed successfully.');
  } else {
    console.log('Usage: node dist/index.js start "<prompt>" | resume [--max-concurrent <number>]');
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error('Error:', err);
    process.exit(1);
  });
}
