import type { McpServer } from "@/mcp.js";
import { getSkills } from "@/cache/skills.js";
import { z } from "zod";
import { debug } from "util";

const SKILL_TEMPLATE_EXPLANATION = `
Retrieves detailed information about a specific skill template.

Skills are community made templates for how to use a specific model/workflow, they usually come with guidelines on how to construct a prompt that is
best suited for that model/workflow.

They will however also typically contain a "command example". These examples are intended to be run on the Graydient Telegram bot, and should not directly be used here.
Instead, you should convert the command to the structured data that the "submit_render_request" tool expects. For example, the following command:

\`\`\`
/wf /run:flux2-turbo /size:896x1152 /images:2 An ultrarealistic photo, natural light ... rest of prompt
\`\`\`

Would instead be submitted to the "submit_render_request" tool like this:

\`\`\`
{
"renderer": "flux2-turbo",
"width": 896,
"height": 1152
"num_images": 2
"workflow_parameters": {
  "images": 2,
  "width": 896,
  "height": 1152
 }
}
\`\`\`

Note: The "workflow_parameters" field in this example has the same fields as the top-level fields of the "submit_render_request" tool, so that workflow_parameters object could be left out (but will not hurt either way).
You would usually use this for the fields you find in the workflow's field mappings, which can be retrieved using the "get_workflow_metadata" tool. "Slot" parameter fields are common for a lot of
workflows, and those would definitely be put into the "workflow_parameters" object.
`

export function registerSkillViewTool(server: McpServer) {
  server.registerTool(
    'skill_view',
    {
      title: 'View Skill Details',
      description: SKILL_TEMPLATE_EXPLANATION,
      annotations: {
        openWorldHint: false,
        idempotentHint: true,
        readOnlyHint: true,
        destructiveHint: false
      },
      inputSchema: z.object({
        slug: z.string().describe('The unique slug of the skill to view.')
      }),
    },
    async (input) => {
      const skills = await getSkills();
      const skill = skills.find(s => s.slug.toLowerCase() === input.slug.toLowerCase());
      debug(`skill_view: slug=${input.slug}, skill=${skill?.name ?? 'not found'}`)

      if (!skill) {
        return {
          content: [{
            type: "text",
            text: `Skill with slug '${input.slug}' not found.`
          }]
        };
      }

      return {
        content: [{
          type: "text",
          text: JSON.stringify(skill, null, 2)
        }]
      };
    }
  );
}