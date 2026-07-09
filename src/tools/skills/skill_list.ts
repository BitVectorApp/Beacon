import type { McpServer } from "@/mcp.js";
import { getSkills } from "@/cache/skills.js";
import { loadManifest } from "@/cache/mapping_engine.js";

interface AbridgedSkillData {
  slug: string;
  name: string;
  description: string;
  associated_workflows: string[] | undefined;
}

export function registerSkillListTool(server: McpServer) {
  server.registerTool(
    'skill_list',
    {
      title: 'List Available Skills',
      description: 'Returns a list of all available skills in the system. To avoid heavy context usage, only the skill name/slug and an abridged version of the descriptions are returned. Use `skill_view` to get the full description and content of a skill.',
      annotations: {
        openWorldHint: false,
        idempotentHint: true,
        readOnlyHint: true,
        destructiveHint: false
      }
    },
    async () => {
      const skills = await getSkills();
      const manifest = loadManifest()
      const filteredSkills: AbridgedSkillData[] = skills
        .flatMap((skill) => {
          if (!skill.is_open_source || skill.content?.length == 0) return []; // LLMs / Agents can't really do anything with a skill that they can't see the source of
          const workflows = manifest.skill_to_workflows[skill.slug];
          return [{
            slug: skill.slug,
            name: skill.name,
            description: skill.description,
            associated_workflows: workflows?.workflows,
          }];
        }).filter((s): s is AbridgedSkillData => s !== undefined);
      return {
        content: [{
          type: "text",
          text: JSON.stringify(filteredSkills, null, 2)
        }]
      };
    }
  );
}