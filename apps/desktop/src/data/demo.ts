import type { DemoFileDef, DemoTreeNode } from "../types";

export const DEMO_TREE: DemoTreeNode[] = [
  { id: 0, parent: null, name: "src", depth: 0, kind: "folder-open", status: "", flow: false, changed: false },
  { id: 1, parent: 0, name: "components", depth: 1, kind: "folder-open", status: "", flow: false, changed: false },
  { id: 2, parent: 1, name: "App.tsx", depth: 2, kind: "tsx", status: "", flow: false, changed: false },
  { id: 3, parent: 1, name: "LoginScreen.tsx", depth: 2, kind: "tsx", status: "", flow: false, changed: false },
  { id: 4, parent: 1, name: "Button.tsx", depth: 2, kind: "tsx", status: "", flow: false, changed: false },
  { id: 5, parent: 0, name: "services", depth: 1, kind: "folder-open", status: "", flow: false, changed: false },
  { id: 6, parent: 5, name: "auth.controller.ts", depth: 2, kind: "ts", status: "FLOW", flow: true, changed: true },
  { id: 7, parent: 5, name: "session.ts", depth: 2, kind: "ts", status: "M", flow: true, changed: true },
  { id: 8, parent: 5, name: "api.client.ts", depth: 2, kind: "ts", status: "", flow: false, changed: false },
  { id: 9, parent: 0, name: "hooks", depth: 1, kind: "folder-closed", status: "", flow: false, changed: false },
  { id: 10, parent: 0, name: "lib", depth: 1, kind: "folder-closed", status: "", flow: false, changed: false },
  { id: 11, parent: 0, name: "utils", depth: 1, kind: "folder-closed", status: "", flow: false, changed: false },
  { id: 12, parent: 0, name: "tests", depth: 1, kind: "folder-open", status: "", flow: false, changed: false },
  { id: 13, parent: 12, name: "auth.test.ts", depth: 2, kind: "ts", status: "U", flow: true, changed: true },
  { id: 14, parent: null, name: "public", depth: 0, kind: "folder-closed", status: "", flow: false, changed: false },
  { id: 15, parent: null, name: "package.json", depth: 0, kind: "json", status: "", flow: false, changed: false },
  { id: 16, parent: null, name: "tsconfig.json", depth: 0, kind: "json", status: "", flow: false, changed: false },
  { id: 17, parent: null, name: "README.md", depth: 0, kind: "md", status: "", flow: false, changed: false },
];

export const DEMO_FILES: Record<string, DemoFileDef> = {
  "auth.controller.ts": {
    name: "auth.controller.ts",
    path: "services / auth.controller.ts",
    language: "typescript",
    lineOffset: 24,
    cursorLine: 16,
    cursorCol: 23,
    content: `import { createSession, revokeSession } from './session';
import { loginSchema } from './schemas';

export async function login(req: Request, res: Response) {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid credentials' });
  }

  const { email, password } = parsed.data;
  const user = await users.findByEmail(email);
  if (!user || !(await verifyPassword(password, user.hash))) {
    logger.warn('Failed login attempt', { email });
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const session = await createSession(user.id);
  res.cookie('session', session.token, { httpOnly: true });
  return res.status(200).json({ user: sanitize(user) });
}

export async function logout(req: Request, res: Response) {
  await revokeSession(req.cookies.session);
}`,
  },
  "session.ts": {
    name: "session.ts",
    path: "services / session.ts",
    language: "typescript",
    lineOffset: 0,
    cursorLine: 0,
    cursorCol: 0,
    content: `export type Session = {
  id: string;
  token: string;
  expiresAt: number;
};

export async function createSession(userId: string) {
  const expiresAt = Date.now() + SESSION_TTL;
  return db.sessions.insert({ userId, expiresAt });
}

export async function revokeSession(id?: string) {
  if (!id) return;
  await db.sessions.delete(id);
}`,
  },
  "auth.test.ts": {
    name: "auth.test.ts",
    path: "tests / auth.test.ts",
    language: "typescript",
    lineOffset: 0,
    cursorLine: 0,
    cursorCol: 0,
    content: `describe('login', () => {
  it('accepts valid credentials', async () => {
    const res = await login(validUser);
    expect(res.status).toBe(200);
  });

  it('rejects an invalid password', async () => {
    const res = await login(wrongPassword);
    expect(res.status).toBe(401);
  });

  it('revokes an expired session', async () => {
    await expect(createSession('u_92f7')).resolves.toBeTruthy();
  });
});`,
  },
  "api.client.ts": {
    name: "api.client.ts",
    path: "services / api.client.ts",
    language: "typescript",
    lineOffset: 0,
    cursorLine: 0,
    cursorCol: 0,
    content: `const API_BASE = '/api';

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(\`\${API_BASE}\${path}\`, {
    credentials: 'include',
    ...init,
  });
  if (!response.ok) {
    throw new Error(\`Request failed: \${response.status}\`);
  }
  return response.json() as Promise<T>;
}`,
  },
  "App.tsx": {
    name: "App.tsx",
    path: "components / App.tsx",
    language: "tsx",
    lineOffset: 0,
    cursorLine: 0,
    cursorCol: 0,
    content: `import { LoginScreen } from './LoginScreen';

export function App() {
  return (
    <main className="app-shell">
      <LoginScreen />
    </main>
  );
}`,
  },
  "LoginScreen.tsx": {
    name: "LoginScreen.tsx",
    path: "components / LoginScreen.tsx",
    language: "tsx",
    lineOffset: 0,
    cursorLine: 0,
    cursorCol: 0,
    content: `export function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  return (
    <form onSubmit={handleLogin}>
      <input value={email} onChange={(e) => setEmail(e.target.value)} />
      <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <Button type="submit">Continue</Button>
    </form>
  );
}`,
  },
  "Button.tsx": {
    name: "Button.tsx",
    path: "components / Button.tsx",
    language: "tsx",
    lineOffset: 0,
    cursorLine: 0,
    cursorCol: 0,
    content: `type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement>;

export function Button({ children, ...props }: ButtonProps) {
  return (
    <button className="button" {...props}>
      {children}
    </button>
  );
}`,
  },
  "package.json": {
    name: "package.json",
    path: "package.json",
    language: "json",
    lineOffset: 0,
    cursorLine: 0,
    cursorCol: 0,
    content: `{
  "name": "aurora-web",
  "private": true,
  "version": "4.12.0",
  "scripts": {
    "dev": "vite",
    "test": "vitest run"
  }
}`,
  },
  "tsconfig.json": {
    name: "tsconfig.json",
    path: "tsconfig.json",
    language: "json",
    lineOffset: 0,
    cursorLine: 0,
    cursorCol: 0,
    content: `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "jsx": "react-jsx",
    "strict": true
  }
}`,
  },
  "README.md": {
    name: "README.md",
    path: "README.md",
    language: "markdown",
    lineOffset: 0,
    cursorLine: 0,
    cursorCol: 0,
    content: `# Aurora Web

Customer checkout and account experience.

## Local development

\`\`\`bash
pnpm install
pnpm dev
\`\`\`
`,
  },
};

export const DEMO_FILENAME_ORDER = Object.keys(DEMO_FILES);
