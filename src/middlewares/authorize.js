const HttpError = require('../utils/httpError');

// authorize('hr')  -> hanya HR.   authorize('hr', 'approver') -> salah satunya.
function authorize(...allowed) {
  return (req, res, next) => {
    const roles = (req.user && req.user.roles) || [];
    if (!allowed.some((role) => roles.includes(role))) {
      return next(new HttpError(403, 'FORBIDDEN', 'Anda tidak punya akses ke fitur ini'));
    }
    next();
  };
}

module.exports = authorize;