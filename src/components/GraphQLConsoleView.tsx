import React, {useState} from 'react';
import {Play} from 'lucide-react';
import {executeGraphQL, GRAPHQL_TEMPLATES} from '../lib/smartshellApi';
import type {AuthSession} from '../types/smartshell';

interface GraphQLConsoleViewProps {
  session: AuthSession;
}

export const GraphQLConsoleView: React.FC<GraphQLConsoleViewProps> = ({session}) => {
  const [query, setQuery] = useState(GRAPHQL_TEMPLATES[0].query);
  const [variablesText, setVariablesText] = useState(GRAPHQL_TEMPLATES[0].variables);
  const [responseText, setResponseText] = useState('');
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRun = async () => {
    setError(null);
    let parsedVariables: Record<string, unknown> | undefined;
    const trimmedVars = variablesText.trim();
    if (trimmedVars && trimmedVars !== '{}') {
      try {
        const parsed = JSON.parse(trimmedVars);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          setError('Variables должны быть валидным JSON-объектом.');
          return;
        }
        parsedVariables = parsed as Record<string, unknown>;
      } catch {
        setError('Ошибка синтаксиса JSON в поле Variables.');
        return;
      }
    }

    setLoading(true);
    const start = performance.now();
    try {
      const result = await executeGraphQL({
        token: session.accessToken,
        endpointKey: session.endpointKey,
        query,
        variables: parsedVariables,
      });
      setDurationMs(Math.round(performance.now() - start));
      setResponseText(JSON.stringify(result, null, 2));
    } catch (err) {
      setDurationMs(Math.round(performance.now() - start));
      setError(err instanceof Error ? err.message : 'Ошибка выполнения запроса.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          {GRAPHQL_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => {
                setQuery(tpl.query);
                setVariablesText(tpl.variables);
                setError(null);
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-blue-500 text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
            >
              {tpl.title}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleRun}
          disabled={loading}
          className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white inline-flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <Play className="w-3.5 h-3.5" />
          <span>{loading ? 'Выполнение...' : 'Выполнить запрос'}</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              GraphQL Query / Mutation
            </label>
            <textarea
              rows={13}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              spellCheck={false}
              className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Variables (JSON)
            </label>
            <textarea
              rows={4}
              value={variablesText}
              onChange={(e) => setVariablesText(e.target.value)}
              spellCheck={false}
              className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 flex flex-col">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Ответ SmartShell API
            </span>
            {durationMs !== null && (
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {durationMs} мс
              </span>
            )}
          </div>
          <pre className="flex-1 min-h-[340px] max-h-[480px] overflow-auto p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
            {responseText || 'Нажмите «Выполнить запрос», чтобы увидеть JSON-ответ вашего клуба.'}
          </pre>
        </div>
      </div>
    </div>
  );
};
