import './styles.css';
import { Application, Container, Graphics, Text } from 'pixi.js';
import { computeStageLayout } from './layout';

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
  const card = new Graphics();

  const titleText = new Text({
    text: 'Rythm Pup',
    style: {
      fontFamily:
        'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      fontSize: 36,
      fontWeight: '800',
      fill: 0xf1f5f9,
    },
  });
  titleText.anchor.set(0.5);

  const subtitleText = new Text({
    text: 'PixiJS + Vite + TypeScript',
    style: {
      fontFamily:
        'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      fontSize: 15,
      fontWeight: '500',
      fill: 0x94a3b8,
    },
  });
  subtitleText.anchor.set(0.5);

  root.addChild(card, titleText, subtitleText);
  app.stage.addChild(root);

  const applyLayout = (width: number, height: number): void => {
    const layout = computeStageLayout(width, height);

    root.position.set(layout.centerX, layout.centerY);

    card.clear();
    card.roundRect(
      -layout.cardWidth / 2,
      -layout.cardHeight / 2,
      layout.cardWidth,
      layout.cardHeight,
      16,
    );
    card.fill({ color: 0x1b2234 });
    card.stroke({ width: 2, color: 0x38bdf8, alpha: 0.45 });

    titleText.style.fontSize = layout.titleFontSize;
    titleText.position.set(0, -16);

    subtitleText.style.fontSize = layout.subtitleFontSize;
    subtitleText.position.set(0, 24);
  };

  applyLayout(app.screen.width, app.screen.height);
  app.renderer.on('resize', (width: number, height: number) => {
    applyLayout(width, height);
  });
}

void bootstrap();
