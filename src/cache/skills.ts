import { join } from "node:path";
import type { GraydientSkill } from "@/tools/models/types.js";
import { debug, getCacheDir } from "@/utils.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { navigatorApiFetch } from "@/api.js";
import { syncSkills as mappingSync } from "./mapping_engine.js";

const SKILLS_CACHE_FILE_NAME = "skills.json";
const ALLOW_ADULT_METADATA = process.env.BEACON_ALLOW_ADULT_METADATA === "1"

export async function getSkills(): Promise<GraydientSkill[]> {
  const cachedSkills = await readSkillsCache().catch(() => null);
  if (!cachedSkills) {
    debug('No cached skills found, syncing...');
    await syncSkills();
    return readSkillsCache();
  }
  if (isSkillsStale()) {
    await syncSkills();
  }
  mappingSync(await readSkillsCache())
  return readSkillsCache();
}

async function readSkillsCache(): Promise<GraydientSkill[]> {
    const path = join(getCacheDir(), SKILLS_CACHE_FILE_NAME);
    if (existsSync(path)) {
        const skills: GraydientSkill[]  = JSON.parse(readFileSync(path, 'utf-8'));
        if (!ALLOW_ADULT_METADATA) return skills.filter(s => s.is_nsfw === false)
        return skills
    } else {
        throw new Error(`Skills cache file not found at ${path}`);
    }
}

function isSkillsStale(): boolean {
  const cachePath = join(getCacheDir(), SKILLS_CACHE_FILE_NAME);
  if (!existsSync(cachePath)) {
    return true;
  }

  const stats = statSync(cachePath);
  const lastModified = stats.mtime;
  const fiveHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000);
  return lastModified < fiveHoursAgo;
}

async function syncSkills() {
  try {
    const response = await navigatorApiFetch(`/api/diffusion/graydient/skills`);
    if (!response.ok) {
      throw new Error(`Failed to sync skills: ${response.status} ${response.statusText}`);
    }
    const skills = (await response.json()) as GraydientSkill[];
    const path = join(getCacheDir(), SKILLS_CACHE_FILE_NAME);
    if (!existsSync(path)) {
      mkdirSync(getCacheDir(), { recursive: true });
    }
    writeFileSync(path, JSON.stringify(skills), 'utf-8');

    mappingSync(skills);

    debug(`Updated skills cache and mappings at ${new Date()}`);
  } catch (error) {
    debug(`Failed to sync skills: ${error}`);
  }
}
