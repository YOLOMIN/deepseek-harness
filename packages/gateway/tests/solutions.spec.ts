import { createServer } from 'node:http';
import { afterEach, expect, it } from 'vitest';
import { parseExecActions, pushSolution } from '../src/solutions.ts';
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()!();
  }
});
it(
  'pushes actionable plans with service and user credentials, never credentials in the payload',
  async () => {
    const requests: Array<{
      authorization: string | undefined
      user: string | string[] | undefined
      body: string
    }> = [];
    const server = createServer(
      (req, res) => {
        void (async () => {
          const chunks: Buffer[] = [];
          for await (const chunk of req as AsyncIterable<Buffer>) {
            chunks.push(Buffer.from(chunk));
          }
          requests.push(
            {
              authorization: req.headers.authorization,
              user: req.headers['x-scmms-user'],
              body: Buffer.concat(chunks).toString(),
            },
          );
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ status: 0, data: { id: 'solution-123' } }));
        })();
      },
    );
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
      server.closeAllConnections();
    }));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('missing address');
    }
    const options = {
      platformOrigin: `http://127.0.0.1:${address.port}`,
      solutionsPath: '/solutions',
      serviceToken: 'service-secret',
      externalUser: 'scmms-user',
      timeoutMs: 1000,
    };
    expect(
      await pushSolution(
        options,
        { sessionId: 'session-1', message: 'inspect', text: 'normal response' },
      ),
    ).toBeUndefined();
    const plan = ['# Repair', '```json', '[{"node":"node-1","cmd":"uptime"}]', '```'].join(
      String.fromCharCode(10),
    );
    expect(
      await pushSolution(options, { sessionId: 'session-1', message: 'inspect', text: plan }),
    ).toMatchObject(
      { pushed: true, id: 'solution-123', actions: 1 },
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject(
      { authorization: 'Bearer service-secret', user: 'scmms-user' },
    );
    const request = requests[0];
    if (request === undefined) {
      throw new Error('Expected the solution request');
    }
    expect(request.body).not.toContain('secret');
    expect(JSON.parse(request.body)).toMatchObject(
      { sessionId: 'session-1', tools: [{ node: 'node-1', cmd: 'uptime' }] },
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      pushSolution(
        { ...options, signal: controller.signal },
        { sessionId: 'session-1', message: 'inspect', text: plan },
      ),
    ).rejects.toThrow();
    expect(requests).toHaveLength(1);
  },
);
it(
  'contains transport failures without turning them into successful approval',
  async () => {
    const plan = ['```json', '[{"node":"n1","cmd":"uptime"}]', '```'].join(
      String.fromCharCode(10),
    );
    expect(
      await pushSolution(
        {
          platformOrigin: 'http://127.0.0.1:1',
          solutionsPath: '/solutions',
          serviceToken: 'service',
          externalUser: 'user',
          timeoutMs: 100,
        },
        { sessionId: 's1', message: 'inspect', text: plan },
      ),
    ).toMatchObject(
      { pushed: false },
    );
  },
);
it(
  'ignores null and primitive fenced JSON before an actionable plan',
  () => {
    for (const value of ['null', 'true', '42', '"plain text"']) {
      const text = [
        '```json',
        value,
        '```',
        '```json',
        '{"exec_actions":[{"node":"n1","cmd":"uptime"}]}',
        '```',
      ].join(
        String.fromCharCode(10),
      );
      expect(parseExecActions(text)).toEqual([{ node: 'n1', cmd: 'uptime' }]);
    }
  },
);
