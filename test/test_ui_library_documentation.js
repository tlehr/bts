'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {Linter} = require('eslint');

const library = path.join(__dirname, '../static/ui-library');
const sources = ['ui-library.js', ...['components', 'examples'].flatMap(directory =>
  fs.readdirSync(path.join(library, directory))
    .filter(name => name.endsWith('.js'))
    .map(name => path.join(directory, name)))];

describe('UI library function documentation', function() {
  for (const file of sources) {
    it('documents parameters and return values in ' + file, function() {
      const linter = new Linter();
      linter.defineRule('function-documentation', {
        create(context) {
          const source = context.getSourceCode();
          const used = new Set();

          function check(node) {
            // A comment can belong to a declaration, object method or factory assignment.
            let doc;
            for (let owner = node; owner && owner.type !== 'Program'; owner = owner.parent) {
              const comment = source.getCommentsBefore(owner).at(-1);
              if (comment?.type === 'Block' && comment.value.startsWith('*')) {
                doc = comment;
                break;
              }
            }
            if (!doc || used.has(doc)) {
              context.report({node, message: 'Give this function its own JSDoc comment.'});
              return;
            }
            used.add(doc);
            const lines = doc.value.split('\n').map(line => line.replace(/^\s*\*\s?/, '').trim()).filter(Boolean);
            const parameters = lines.filter(line => /^@param\s+\{.+\}\s+\[?[\w$]+(?:[=\]\s]|$)/.test(line));
            if (lines[0]?.startsWith('@') || !lines.some(line => /^@returns\s+\{.+\}/.test(line)) ||
                parameters.length !== node.params.length) {
              context.report({node, message: 'Document the purpose, every parameter and the return type.'});
            }
          }
          return {FunctionDeclaration: check, FunctionExpression: check, ArrowFunctionExpression: check};
        },
      });
      const messages = linter.verify(fs.readFileSync(path.join(library, file), 'utf8'), {
        parserOptions: {ecmaVersion: 'latest'},
        rules: {'function-documentation': 'error'},
      });
      assert.deepEqual(messages.map(message => message.line + ': ' + message.message), []);
    });
  }
});
