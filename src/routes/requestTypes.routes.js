const router = require('express').Router();
const requestTypesController = require('../controllers/requestTypes.controller');
const authenticate = require('../middlewares/authenticate');

router.get('/', authenticate, requestTypesController.getRequestTypes);

module.exports = router;