'use strict';

const path = require('path');

if (!process.env.STUDIO_DATA_DIR && process.env.LOCALAPPDATA) {
  process.env.STUDIO_DATA_DIR = path.join(process.env.LOCALAPPDATA, 'MomoPet', 'studio-data');
}

require('../server.js');
