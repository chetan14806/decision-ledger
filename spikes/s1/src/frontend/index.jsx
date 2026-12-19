// THROWAWAY SPIKE UI: runs the probe and shows the raw JSON.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Button, CodeBlock, Inline, Stack, Strong, Text } from '@forge/react';
import { invoke, rovo } from '@forge/bridge';

const App = () => {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [rovoOn, setRovoOn] = useState('checking');

  const run = () => {
    setData(null);
    setErr(null);
    invoke('probe').then(setData).catch((e) => setErr(String(e)));
  };

  useEffect(() => {
    run();
    rovo.isEnabled().then((v) => setRovoOn(String(v))).catch(() => setRovoOn('error'));
  }, []);

  const openAgent = () =>
    rovo.open({ type: 'forge', agentName: 'S1 Spike Agent', agentKey: 's1-agent', prompt: 'Run the probe' })
      .catch((e) => setErr('rovo.open failed: ' + String(e)));

  return (
    <Stack space="space.100">
      <Text><Strong>S1 spike</Strong> (throwaway). rovo.isEnabled(): {rovoOn}</Text>
      <Inline space="space.100">
        <Button onClick={run}>Run again</Button>
        <Button onClick={openAgent}>Open spike agent</Button>
      </Inline>
      {err && <Text>Error: {err}</Text>}
      {data ? <CodeBlock language="json" text={JSON.stringify(data, null, 1)} /> : <Text>Running…</Text>}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
