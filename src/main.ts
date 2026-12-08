import { GameApp, parseUrlLaunchParams } from './client/gameApp';

function bootstrap(): void {
  const root = document.getElementById('app');
  if (!root) {
    throw new Error('Missing #app root container');
  }
  const launchParams = parseUrlLaunchParams(window.location.search);
  new GameApp(root, launchParams);
}

bootstrap();
