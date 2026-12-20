export const RESPONSE_TEXT = {
  suggestion: {
    scope: 'suggestion.scope',
  },
  heading: {
    kicker: 'heading.kicker',
    title: 'heading.title',
    duration: 'heading.duration',
  },
  source: { from: 'source.from' },
  empty: {
    title: 'empty.title',
    description: 'empty.description',
  },
  loading: {
    title: 'loading.title',
    description: 'loading.description',
  },
  error: {
    title: 'error.title',
  },
  tabs: {
    label: 'tabs.label',
    body: 'tabs.body',
    headers: 'tabs.headers',
    cookies: 'tabs.cookies',
    tests: 'tabs.tests',
    console: 'tabs.console',
  },
  body: {
    empty: 'body.empty',
    copy: 'body.copy',
    copied: 'body.copied',
    saveExample: 'body.saveExample',
    copyRef: 'body.copyRef',
    referenceCopied: 'body.referenceCopied',
    referenceCopyFailed: 'body.referenceCopyFailed',
    saveVariable: 'body.saveVariable',
    languageJson: 'body.languageJson',
    languageText: 'body.languageText',
  },
  headers: {
    empty: 'headers.empty',
  },
  cookies: {
    empty: 'cookies.empty',
    fallbackName: 'cookies.fallbackName',
  },
  tests: {
    empty: 'tests.empty',
    passed: 'tests.passed',
    failed: 'tests.failed',
  },
  console: {
    empty: 'console.empty',
    pre: 'console.pre',
    post: 'console.post',
    truncated: 'console.truncated',
    skippedNoEnvironment: 'console.skippedNoEnvironment',
    skippedSecret: 'console.skippedSecret',
    errorAtLine: 'console.errorAtLine',
  },
} as const
