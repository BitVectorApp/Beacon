import * as fs from 'fs';
import * as path from 'path';
import type { GraydientSkill, GraydientWorkflow } from '@/tools/models/types.js';
import { debug, getCacheDir, warn } from '@/utils.js';
import { getWorkflows } from '@/cache/workflows.js';

const MANIFEST_PATH = path.join(getCacheDir(), './mapping_manifest.json');

interface WorkflowSkillMappingManifest {
  skill_to_workflows: Record<string, { workflows: string[]; }>;
  workflow_to_skills: Record<string, string[]>;
}

let manifest: WorkflowSkillMappingManifest = {
  skill_to_workflows: {},
  workflow_to_skills: {}
};

export function loadManifest(): WorkflowSkillMappingManifest {
  if (!fs.existsSync(MANIFEST_PATH)) {
    debug(`Workflow <-> Skill Manifest not found at ${MANIFEST_PATH}, initializing new manifest.`);
    manifest = { skill_to_workflows: {}, workflow_to_skills: {} };
    saveManifest();
    return manifest;
  }

  try {
    const data = fs.readFileSync(MANIFEST_PATH, 'utf8');
    manifest = JSON.parse(data);
    return manifest;
  } catch (err) {
    warn("Failed to load Workflow <-> Skill manifest:", err);
    return { skill_to_workflows: {}, workflow_to_skills: {} };
  }
}

export function saveManifest(): void {
  try {
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
  } catch (err) {
    warn("Failed to save Workflow <-> Skill manifest:", err);
  }
}

/**
 * Scans a skill's content for workflow slugs wrapped in brackets [slug].
 * Updates the manifest with the discovered relationships.
 */
export async function scanSkillContent(skill: GraydientSkill): Promise<void> {
  if (!skill.content) return;

  // Regex to find [slug] patterns
  const regex = /\[([a-z0-9-]+)\]/gi;
  let match;
  const foundWorkflows: string[] = [];

  while ((match = regex.exec(skill.content)) !== null) {
    const slug = match[1];
    if (slug && !foundWorkflows.includes(slug)) {
      foundWorkflows.push(slug);
    }
  }

  const availableWorkflows = await getWorkflows();;

  if (foundWorkflows.length > 0) {
    const validWorkflows = foundWorkflows.filter(wf => availableWorkflows.some((w) => w.slug.toLowerCase() === wf.toLowerCase() || w.name.toLowerCase() === wf.toLowerCase() ));

    if (validWorkflows.length > 0) {

      manifest.skill_to_workflows[skill.slug] = {
        workflows: validWorkflows,
      };

      validWorkflows.forEach(wf => {
        if (!manifest.workflow_to_skills[wf]) {
          manifest.workflow_to_skills[wf] = [];
        }
        if (!manifest.workflow_to_skills[wf].includes(skill.slug)) {
          manifest.workflow_to_skills[wf].push(skill.slug);
        }
      });

      saveManifest();
    }
  }
}

export async function syncSkills(skills: GraydientSkill[]): Promise<void> {
  loadManifest();
  await Promise.all(skills.map(scanSkillContent));
  saveManifest();
}

/**
 * Enriches a workflow metadata object with its associated skills.
 */
export function enrichWorkflow(workflow: GraydientWorkflow): GraydientWorkflow {
  const associated = manifest.workflow_to_skills[workflow.slug] || [];
  return {
    ...workflow,
    associated_skills: associated
  };
}

loadManifest();
