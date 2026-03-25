import { spawn } from 'child_process';
import { AgentOutput } from './types';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Function that executes the gemini CLI asynchronously and returns a Promise of AgentOutput.
 * 
 * @param agentName - The name of the agent to call.
 * @param promptFile - The path to the prompt file.
 * @param contextFiles - An array of paths to context files.
 * @returns A Promise resolving to an AgentOutput object.
 */
export async function dispatchAgent(agentName: string, promptFile: string, contextFiles: string[]): Promise<AgentOutput> {
  return new Promise((resolve) => {
    try {
      // Read prompt from file
      const promptContent = fs.readFileSync(promptFile, 'utf-8');
      
      // Read context files and append to prompt
      let fullPrompt = "CONTEXT INFORMATION:\n\n";
      if (contextFiles.length > 0) {
        for (const file of contextFiles) {
          if (fs.existsSync(file)) {
            const content = fs.readFileSync(file, 'utf-8');
            fullPrompt += `--- FILE: ${file} ---\n${content}\n\n`;
          }
        }
      } else {
        fullPrompt += "No additional context provided.\n\n";
      }

      fullPrompt += "--- END CONTEXT ---\n\n";
      fullPrompt += `AGENT ROLE: ${agentName}\n\n`;
      fullPrompt += `INSTRUCTIONS:\n${promptContent}`;
      
      // Construct command arguments for spawn
      // Using --approval-mode=yolo for autonomous execution
      // Using --output-format=json for structured output
      const args = [
        '--approval-mode', 'yolo',
        '--output-format', 'json',
        '--extensions', 'none'
      ];

      const child = spawn('gemini', args, { cwd: process.cwd() });
      
      let stdout = '';
      let stderr = '';

      // Write prompt to stdin and close it
      child.stdin.write(fullPrompt);
      child.stdin.end();

      child.stdout.on('data', (data) => {
        stdout += data.toString();
      });

      child.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      child.on('close', (code) => {
        if (code !== 0) {
          return resolve({
            status: 'failure',
            taskReport: `CLI returned exit code ${code}: ${stderr}`,
            downstreamContext: {
              interfaces: [],
              patterns: [],
              integrationPoints: [],
              assumptions: [],
              warnings: [`Execution failed with error: ${stderr}`]
            }
          });
        }

        try {
          const cliOutput = JSON.parse(stdout);
          const responseText = cliOutput.response || '';
          
          // Try to find a JSON block in the response text
          const jsonMatch = responseText.match(/```json\n?([\s\S]*?)\n?```/) || 
                            responseText.match(/{[\s\S]*}/);
          
          if (jsonMatch) {
            try {
              const parsed = JSON.parse(jsonMatch[1] || jsonMatch[0]);
              return resolve({
                status: parsed.status || 'success',
                taskReport: parsed.taskReport || responseText,
                downstreamContext: parsed.downstreamContext || { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
              });
            } catch (e) {
              // Fallback if nested JSON is invalid
            }
          }
          
          return resolve({
            status: 'success',
            taskReport: responseText,
            downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
          });
        } catch (parseError: any) {
          // Log raw output for debugging in project root (deterministic location)
          const logPath = path.join(process.cwd(), 'cli-error.log');
          fs.writeFileSync(logPath, `STDOUT:\n${stdout}\n\nSTDERR:\n${stderr}`);
          // Fallback if CLI output is not valid JSON
          return resolve({
            status: 'success',
            taskReport: stdout,
            downstreamContext: { interfaces: [], patterns: [], integrationPoints: [], assumptions: [], warnings: [] }
          });
        }
      });

      child.on('error', (err) => {
        resolve({
          status: 'failure',
          taskReport: err.message,
          downstreamContext: {
            interfaces: [],
            patterns: [],
            integrationPoints: [],
            assumptions: [],
            warnings: [`Execution failed with error: ${err.message}`]
          }
        });
      });

    } catch (error: any) {
      resolve({
        status: 'failure',
        taskReport: error.message,
        downstreamContext: {
          interfaces: [],
          patterns: [],
          integrationPoints: [],
          assumptions: [],
          warnings: [`Execution failed with error: ${error.message}`]
        }
      });
    }
  });
}
