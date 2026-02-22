import * as fs from 'fs/promises';
import { TaskState, Phase } from './types';

export class StateStore {
  private filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  async load(): Promise<TaskState | null> {
    try {
      const data = await fs.readFile(this.filePath, 'utf-8');
      return JSON.parse(data) as TaskState;
    } catch (error: any) {
      if (error.code === 'ENOENT') {
        return null;
      }
      if (error instanceof SyntaxError) {
        throw new Error(`State file at ${this.filePath} is corrupted: ${error.message}`);
      }
      throw error;
    }
  }

  async save(state: TaskState): Promise<void> {
    const data = JSON.stringify(state, null, 2);
    await fs.writeFile(this.filePath, data, 'utf-8');
  }

  async updatePhase(phaseName: string, update: Partial<Phase>): Promise<void> {
    const state = await this.load();
    if (!state) {
      throw new Error('State not found. Cannot update phase.');
    }

    const phase = state.phases[phaseName];
    if (!phase) {
      throw new Error(`Phase "${phaseName}" not found in state.`);
    }

    state.phases[phaseName] = {
      ...phase,
      ...update,
    };

    await this.save(state);
  }
}
