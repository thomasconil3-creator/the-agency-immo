const app = require('./index.js');

module.exports = function handler(req, res) {
  return app(req, res);
};
