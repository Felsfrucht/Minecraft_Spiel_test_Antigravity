import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const FORBIDDEN_SIM_GLOBALS = [
  'window',
  'self',
  'document',
  'navigator',
  'AudioContext',
  'webkitAudioContext',
  'Worker',
  'indexedDB',
  'localStorage',
  'sessionStorage',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'HTMLElement',
  'HTMLCanvasElement',
  'WebGLRenderingContext',
  'WebGL2RenderingContext',
  'Window',
  'Document',
  'Navigator',
  'IDBDatabase',
  'Storage',
];

const FORBIDDEN_SIM_TYPES = [
  'HTMLElement',
  'HTMLCanvasElement',
  'WebGLRenderingContext',
  'WebGL2RenderingContext',
  'AudioContext',
  'webkitAudioContext',
  'Worker',
  'Window',
  'Document',
  'Navigator',
  'IDBDatabase',
  'Storage',
];

const FORBIDDEN_SIM_TYPE_QUERY_NAMES = FORBIDDEN_SIM_GLOBALS;

function stripAnchors(regexSource) {
  return regexSource.replace(/^\^/, '').replace(/\$$/, '');
}

function toEsqueryRegex(regexSource) {
  return regexSource.replace(/\\\//g, '\\x2f').replace(/\//g, '\\x2f');
}

const FORBIDDEN_THREE_IMPORT_REGEX = /^three(?:[/?#].*)?$/.source;

const FORBIDDEN_SIM_IMPORT_REGEX =
  /^(?:(?:\.\.?\/|\/|(?:@|src)\/)(?:\/|[^/]+\/)*)?(?:render|audio|ui|input|persistence|workers|client)(?:\.(?:d\.)?[cm]?[jt]sx?)?(?:[/?#].*)?$/
    .source;

const FORBIDDEN_COMBINED_IMPORT_SELECTOR_REGEX = toEsqueryRegex(
  `^(?:${stripAnchors(FORBIDDEN_THREE_IMPORT_REGEX)}|${stripAnchors(FORBIDDEN_SIM_IMPORT_REGEX)})$`,
);

const FORBIDDEN_SIM_DYN_IMPORT_SELECTOR = `ImportExpression[source.value=/${FORBIDDEN_COMBINED_IMPORT_SELECTOR_REGEX}/]`;

const FORBIDDEN_SIM_DYN_TEMPLATE_IMPORT_SELECTOR = [
  `ImportExpression[source.type="TemplateLiteral"][source.expressions.length=0][source.quasis.0.value.raw=/${FORBIDDEN_COMBINED_IMPORT_SELECTOR_REGEX}/]`,
  `ImportExpression[source.type="TemplateLiteral"][source.expressions.length=0][source.quasis.0.value.cooked=/${FORBIDDEN_COMBINED_IMPORT_SELECTOR_REGEX}/]`,
].join(', ');

const FORBIDDEN_SIM_TS_IMPORT_TYPE_SELECTOR = [
  `TSImportType[source.value=/${FORBIDDEN_COMBINED_IMPORT_SELECTOR_REGEX}/]`,
  `TSImportType[source.type="TemplateLiteral"][source.expressions.length=0][source.quasis.0.value.raw=/${FORBIDDEN_COMBINED_IMPORT_SELECTOR_REGEX}/]`,
  `TSImportType[source.type="TemplateLiteral"][source.expressions.length=0][source.quasis.0.value.cooked=/${FORBIDDEN_COMBINED_IMPORT_SELECTOR_REGEX}/]`,
].join(', ');

const FORBIDDEN_SIM_TYPE_REGEX = `^(${FORBIDDEN_SIM_TYPES.join('|')})$`;

const FORBIDDEN_SIM_TYPE_SELECTOR = [
  `TSTypeReference[typeName.name=/${FORBIDDEN_SIM_TYPE_REGEX}/]`,
  `TSTypeReference TSQualifiedName[right.name=/${FORBIDDEN_SIM_TYPE_REGEX}/]`,
  `TSTypeReference TSQualifiedName[left.name=/${FORBIDDEN_SIM_TYPE_REGEX}/]`,
  `TSInterfaceHeritage[expression.name=/${FORBIDDEN_SIM_TYPE_REGEX}/]`,
  `TSInterfaceHeritage MemberExpression[property.name=/${FORBIDDEN_SIM_TYPE_REGEX}/]`,
  `TSInterfaceHeritage MemberExpression[object.name=/${FORBIDDEN_SIM_TYPE_REGEX}/]`,
  `TSClassImplements[expression.name=/${FORBIDDEN_SIM_TYPE_REGEX}/]`,
  `TSClassImplements MemberExpression[property.name=/${FORBIDDEN_SIM_TYPE_REGEX}/]`,
  `TSClassImplements MemberExpression[object.name=/${FORBIDDEN_SIM_TYPE_REGEX}/]`,
].join(', ');

const FORBIDDEN_SIM_TYPE_QUERY_REGEX = `^(${FORBIDDEN_SIM_TYPE_QUERY_NAMES.join('|')})$`;

const FORBIDDEN_SIM_TYPE_QUERY_SELECTOR = [
  `TSTypeQuery[exprName.name=/${FORBIDDEN_SIM_TYPE_QUERY_REGEX}/]`,
  `TSTypeQuery TSQualifiedName[right.name=/${FORBIDDEN_SIM_TYPE_QUERY_REGEX}/]`,
  `TSTypeQuery TSQualifiedName[left.name=/${FORBIDDEN_SIM_TYPE_QUERY_REGEX}/]`,
  `TSIndexedAccessType[objectType.type="TSTypeQuery"][objectType.exprName.name=/^(globalThis|self|window)$/][indexType.literal.value=/${FORBIDDEN_SIM_TYPE_QUERY_REGEX}/]`,
].join(', ');

export default defineConfig([
  {
    ignores: ['dist/**', 'node_modules/**', 'tests/e2e/suite/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/sim/**/*.ts', 'src/sim/**/*.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'three',
              message: 'src/sim/ must stay pure TypeScript with zero Three.js imports.',
            },
          ],
          patterns: [
            {
              group: ['three/*', 'three/**'],
              message: 'src/sim/ must stay pure TypeScript with zero Three.js imports.',
            },
            {
              regex: FORBIDDEN_THREE_IMPORT_REGEX,
              message: 'src/sim/ must stay pure TypeScript with zero Three.js imports.',
            },
            {
              regex: FORBIDDEN_SIM_IMPORT_REGEX,
              message: 'src/sim/ must not import browser/rendering/audio/ui/worker/persistence/client layers.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        {
          globals: FORBIDDEN_SIM_GLOBALS.map((name) => ({
            name,
            message: 'src/sim/ must stay pure TypeScript with zero browser/DOM/WebAudio/Worker/IDB globals.',
          })),
          checkGlobalObject: true,
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: FORBIDDEN_SIM_DYN_IMPORT_SELECTOR,
          message: 'src/sim/ must not dynamically import Three.js or non-sim layers.',
        },
        {
          selector: FORBIDDEN_SIM_DYN_TEMPLATE_IMPORT_SELECTOR,
          message: 'src/sim/ must not dynamically import Three.js or non-sim layers via template literals.',
        },
        {
          selector: FORBIDDEN_SIM_TS_IMPORT_TYPE_SELECTOR,
          message: 'src/sim/ must not use TypeScript import() types referencing Three.js or non-sim layers.',
        },
        {
          selector: FORBIDDEN_SIM_TYPE_SELECTOR,
          message: 'src/sim/ must not reference DOM/WebGL/WebAudio/Worker/IDB/Storage types.',
        },
        {
          selector: FORBIDDEN_SIM_TYPE_QUERY_SELECTOR,
          message: 'src/sim/ must not reference browser/DOM/WebAudio/Worker/IDB globals via typeof type queries.',
        },
      ],
    },
  },
]);
