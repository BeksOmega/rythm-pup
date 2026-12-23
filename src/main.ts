import './styles.css';
import { Application, Container, Graphics, Text } from 'pixi.js';

const FONT_FAMILY =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const CARD_WIDTH = 240;
const CARD_HEIGHT = 128;

async function bootstrap(): Promise<void> {
  const stageContainer = document.getElementById('stage-container');
  if (!stageContainer) {
    throw new Error('Missing required DOM element #stage-container');
  }

  const app = new Application();
  await app.init({
    background: '#131722',
    antialias: true,
    autoDensity: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    resizeTo: stageContainer,
  });

  stageContainer.appendChild(app.canvas);

  const root = new Container();
  const card = new Graphics()
    .roundRect(-CARD_WIDTH / 2, -CARD_HEIGHT / 2, CARD_WIDTH, CARD_HEIGHT, 16)
    .fill({ color: 0x1b2234 })
    .stroke({ width: 2, color: 0x38bdf8, alpha: 0.45 });

  const titleText = new Text({
    text: 'Rythm Pup',
    style: {
      fontFamily: FONT_FAMILY,
      fontSize: 28,
      fontWeight: '800',
      fill: 0xf1f5f9,
    },
  });
  titleText.anchor.set(0.5);
  titleText.position.set(0, -14);

  const subtitleText = new Text({
    text: 'PixiJS + Vite + TypeScript',
    style: {
      fontFamily: FONT_FAMILY,
      fontSize: 13,
      fontWeight: '500',
      fill: 0x94a3b8,
    },
  });
  subtitleText.anchor.set(0.5);
  subtitleText.position.set(0, 20);

  root.addChild(card, titleText, subtitleText);
  app.stage.addChild(root);

  const centerRoot = (width: number, height: number): void => {
    root.position.set(width / 2, height / 2);
  };

  centerRoot(app.screen.width, app.screen.height);
  app.renderer.on('resize', centerRoot);
}

void bootstrap();
