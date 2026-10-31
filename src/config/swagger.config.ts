import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

type SwaggerConfigOptions = {
  enabled: boolean;
};

export const setupSwagger = (
  app: INestApplication,
  options: SwaggerConfigOptions,
): void => {
  if (!options.enabled) {
    return;
  }

  const config = new DocumentBuilder()
    .setTitle('Taskboardly API')
    .setDescription('API contract for the Taskboardly BE/FE integration.')
    .setVersion('1.0')
    .addCookieAuth(
      'refreshToken',
      {
        type: 'apiKey',
        in: 'cookie',
        name: 'refreshToken',
        description: 'JWT refresh token cookie',
      },
      'refreshToken',
    )
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'JWT access token for Postman/Swagger testing',
      },
      'bearer',
    )
    .build();

  const document = SwaggerModule.createDocument(app, config);

  SwaggerModule.setup('docs', app, document, {
    jsonDocumentUrl: 'docs-json',
    swaggerOptions: {
      persistAuthorization: true,
    },
    customSiteTitle: 'Taskboardly API Docs',
  });
};
