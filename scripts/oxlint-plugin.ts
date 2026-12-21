import { type CreateOnceRule, eslintCompatPlugin } from '@oxlint/plugins';

export default eslintCompatPlugin({
  meta: { name: 'loaf' },
  rules: {
    'no-unnecessary-template': {
      meta: { fixable: 'code' },
      createOnce(context) {
        return {
          TemplateLiteral(node) {
            if (node.expressions.length !== 0 || node.parent.type === 'TaggedTemplateExpression') {
              return;
            }

            const raw = context.sourceCode.getText(node).slice(1, -1);
            if (/['\r\n\u2028\u2029]/u.test(raw)) return;

            const value = raw.replace(/\\(?:\\|`|\$)/gu, (escape) =>
              escape === '\\\\' ? escape : escape.slice(1),
            );
            const quoted = `'${value}'`;
            const replacement = node.parent.type === 'ExpressionStatement' ? `(${quoted})` : quoted;

            context.report({
              node,
              message: 'Use a quoted string instead of an unnecessary template literal.',
              fix: (fixer) => fixer.replaceText(node, replacement),
            });
          },
        };
      },
    } satisfies CreateOnceRule,
  },
});
