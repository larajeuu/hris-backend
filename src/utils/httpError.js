class HttpError extends Error {
  // extra: properti tambahan di objek error, misalnya { details, alternatives }
  constructor(statusCode, code, message, fields, extra) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.fields = fields;
    this.extra = extra;
  }
}

module.exports = HttpError;
