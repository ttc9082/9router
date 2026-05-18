// Re-export from open-sse with localDb integration
import { getModelAliases, getComboByName, getProviderConnections, getProviderNodes } from "@/lib/localDb";
import { parseModel as parseModelCore, resolveModelAliasFromMap, getModelInfoCore } from "open-sse/services/model.js";

// Local provider alias overrides (HMR-friendly, applied on top of open-sse map)
const LOCAL_PROVIDER_ALIASES = {
  xmtp: "xiaomi-tokenplan",
  "xiaomi-tokenplan": "xiaomi-tokenplan",
};

export function parseModel(modelStr) {
  const parsed = parseModelCore(modelStr);
  if (parsed?.providerAlias && LOCAL_PROVIDER_ALIASES[parsed.providerAlias]) {
    return { ...parsed, provider: LOCAL_PROVIDER_ALIASES[parsed.providerAlias] };
  }
  return parsed;
}

/**
 * Resolve model alias from localDb
 */
export async function resolveModelAlias(alias) {
  const aliases = await getModelAliases();
  return resolveModelAliasFromMap(alias, aliases);
}

/**
 * Get full model info (parse or resolve)
 */
export async function getModelInfo(modelStr) {
  const parsed = parseModel(modelStr);

  if (!parsed.isAlias) {
    // Always check provider-node prefix matching using original input first
    const openaiNodes = await getProviderNodes({ type: "openai-compatible" });
    const matchedOpenAI = openaiNodes.find((node) => node.prefix === parsed.providerAlias);
    if (matchedOpenAI) {
      return { provider: matchedOpenAI.id, model: parsed.model };
    }

    const anthropicNodes = await getProviderNodes({ type: "anthropic-compatible" });
    const matchedAnthropic = anthropicNodes.find((node) => node.prefix === parsed.providerAlias);
    if (matchedAnthropic) {
      return { provider: matchedAnthropic.id, model: parsed.model };
    }

    const embeddingNodes = await getProviderNodes({ type: "custom-embedding" });
    const matchedEmbedding = embeddingNodes.find((node) => node.prefix === parsed.providerAlias);
    if (matchedEmbedding) {
      return { provider: matchedEmbedding.id, model: parsed.model };
    }
    return {
      provider: parsed.provider,
      model: parsed.model
    };
  }


  const combo = await getComboByName(parsed.model);
  if (combo) {
    // Return null provider to signal this should be handled as combo
    // The caller (handleChat) will detect this and handle it as combo
    return { provider: null, model: parsed.model };
  }

  const unprefixedProvider = await resolveUnprefixedProvider(parsed.model);
  if (unprefixedProvider) {
    return { provider: unprefixedProvider, model: parsed.model };
  }

  return getModelInfoCore(modelStr, getModelAliases);
}

async function resolveUnprefixedProvider(model) {
  const nodes = [
    ...(await getProviderNodes({ type: "openai-compatible" })),
    ...(await getProviderNodes({ type: "anthropic-compatible" })),
    ...(await getProviderNodes({ type: "custom-embedding" })),
  ].filter((node) => node.prefix === "");

  if (nodes.length === 0) return null;

  const nodeIds = new Set(nodes.map((node) => node.id));
  const connections = (await getProviderConnections())
    .filter((connection) => connection.isActive !== false && nodeIds.has(connection.provider));

  const explicitMatches = connections.filter((connection) => {
    const enabledModels = connection.providerSpecificData?.enabledModels;
    return (
      connection.defaultModel === model ||
      (Array.isArray(enabledModels) && enabledModels.includes(model))
    );
  });

  if (explicitMatches.length === 1) return explicitMatches[0].provider;
  if (explicitMatches.length > 1) return null;
  if (connections.length === 1) return connections[0].provider;
  return null;
}

/**
 * Check if model is a combo and get models list
 * @returns {Promise<string[]|null>} Array of models or null if not a combo
 */
export async function getComboModels(modelStr) {
  // Only check if it's not in provider/model format
  if (modelStr.includes("/")) return null;

  const combo = await getComboByName(modelStr);
  if (combo && combo.models && combo.models.length > 0) {
    return combo.models;
  }
  return null;
}
