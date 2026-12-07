db.getSiblingDB('ohc_platform').createUser({
  user: 'ohc_app',
  pwd: process.env.MONGO_APP_PASSWORD,
  roles: [{ role: 'readWrite', db: 'ohc_platform' }],
});
