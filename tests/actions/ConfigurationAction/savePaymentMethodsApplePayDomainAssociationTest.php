<?php

namespace PayPlug\tests\actions\ConfigurationAction;

/**
 * @group unit
 * @group action
 * @group configuration_action
 */
class savePaymentMethodsApplePayDomainAssociationTest extends BaseConfigurationAction
{
    private $domain_association_action;
    private $domain_association_storage;
    private $factory;
    private $modal_translation;
    private $previous_payment_methods;
    private $scoped_payment_methods;
    private $shop_adapter;

    public function setUp(): void
    {
        parent::setUp();

        $this->modal_translation = [
            'confirmation' => [
                'text' => 'modal.confirmation.text',
                'submit' => 'modal.confirmation.submit',
            ],
        ];

        $this->previous_payment_methods = json_encode(['standard' => true, 'applepay' => false]);
        $this->configuration_class->shouldReceive('getValue')
            ->with('payment_methods')
            ->andReturnUsing(function () {
                return $this->previous_payment_methods;
            });
        $this->configuration_class->shouldReceive('getValue')
            ->with('sandbox_mode')
            ->andReturn('0');
        $this->configuration_class->shouldReceive('set')
            ->with('payment_methods', \Mockery::any())
            ->andReturn(true)
            ->byDefault();
        $this->scoped_payment_methods = [];
        $this->configuration_class->shouldReceive('getScopedValue')
            ->andReturnUsing(function ($key, $id_shop_group, $id_shop) {
                $this->assertSame('payment_methods', $key);

                return isset($this->scoped_payment_methods[$id_shop_group . '/' . $id_shop])
                    ? $this->scoped_payment_methods[$id_shop_group . '/' . $id_shop]
                    : false;
            });
        $this->api_service->shouldReceive('initialize')->andReturn(true);

        $this->domain_association_storage = \Mockery::mock('UnifiedDomainAssociationStorage');
        $this->domain_association_storage->shouldReceive('purge')->andReturn(true)->byDefault();
        $this->factory = \Mockery::mock('UnifiedApiPaymentServiceFactory');
        $this->factory->shouldReceive('createDomainAssociationStorage')
            ->andReturn($this->domain_association_storage)
            ->byDefault();
        $this->module->shouldReceive('getService')
            ->with('payplug.unified.payment_service_factory')
            ->andReturn($this->factory)
            ->byDefault();

        $this->domain_association_action = \Mockery::mock('ApplePayDomainAssociationAction');
        $this->domain_association_action->shouldReceive('ensureStoredAction')->andReturn(true)->byDefault();
        $this->module->shouldReceive('getService')
            ->with('payplug.action.apple_pay_domain_association')
            ->andReturn($this->domain_association_action)
            ->byDefault();

        $this->shop_adapter = \Mockery::mock('ShopAdapter');
        $this->shop_adapter->shouldReceive('isFeatureActive')->andReturn(false)->byDefault();
        $this->plugin->shouldReceive([
            'getShop' => $this->shop_adapter,
        ]);
    }

    public function testDisablingApplePayRemovesTheDomainAssociation()
    {
        $this->givenApplePayWasEnabled();
        $this->domain_association_storage->shouldReceive('purge')->once()->andReturn(true);
        $this->domain_association_action->shouldNotReceive('ensureStoredAction');

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(false)));
        $this->logger->shouldNotHaveReceived('addLog', [\Mockery::any(), 'error']);
    }

    public function testDisablingApplePayWithoutTheApplePayFieldRemovesTheDomainAssociation()
    {
        $this->givenApplePayWasEnabled();
        $this->domain_association_storage->shouldReceive('purge')->once()->andReturn(true);

        $datas = new \stdClass();
        $datas->enable_standard = true;

        $this->assertSame($this->getSuccess(), $this->save($datas));
    }

    public function testKeepingApplePayEnabledLeavesTheDomainAssociationAlone()
    {
        $this->givenApplePayWasEnabled();
        $this->domain_association_storage->shouldNotReceive('purge');
        $this->domain_association_action->shouldNotReceive('ensureStoredAction');

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(true)));
    }

    public function testSavingWithApplePayAlreadyDisabledLeavesTheDomainAssociationAlone()
    {
        $this->domain_association_storage->shouldNotReceive('purge');
        $this->domain_association_action->shouldNotReceive('ensureStoredAction');

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(false)));
    }

    public function previousPaymentMethodsWithoutApplePayProvider()
    {
        yield 'nothing stored' => [false];

        yield 'invalid JSON' => ['{"applepay":'];

        yield 'not an object' => ['"applepay"'];

        yield 'no applepay entry' => ['{"standard":true}'];
    }

    /**
     * @dataProvider previousPaymentMethodsWithoutApplePayProvider
     *
     * @param mixed $previous
     */
    public function testAPreviousValueWithoutApplePayCountsAsDisabled($previous)
    {
        $this->previous_payment_methods = $previous;
        $this->domain_association_storage->shouldNotReceive('purge');

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(false)));
    }

    public function testNothingIsRemovedWhenThePaymentMethodsCannotBeStored()
    {
        $this->givenApplePayWasEnabled();
        $this->configuration_class->shouldReceive('set')
            ->with('payment_methods', \Mockery::any())
            ->andReturn(false);
        $this->domain_association_storage->shouldNotReceive('purge');

        $this->assertFalse($this->save($this->getDatas(false))['success']);
    }

    public function testTheSaveSucceedsAndAnErrorIsLoggedWhenTheDomainAssociationCannotBeRemoved()
    {
        $this->givenApplePayWasEnabled();
        $this->domain_association_storage->shouldReceive('purge')->once()->andReturn(false);

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(false)));
        $this->assertErrorLogged('/^ConfigurationAction::savePaymentMethods\(\) - Apple Pay domain association could not be removed: /');
    }

    public function testTheSaveSucceedsAndAnErrorIsLoggedWhenThePurgeThrows()
    {
        $this->givenApplePayWasEnabled();
        $this->domain_association_storage->shouldReceive('purge')
            ->once()
            ->andThrow(new \RuntimeException('configuration table locked'));

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(false)));
        $this->assertErrorLogged('/could not be removed: RuntimeException: configuration table locked$/');
    }

    public function testTheSaveSucceedsAndAnErrorIsLoggedWhenTheFactoryIsNotRegistered()
    {
        $this->givenApplePayWasEnabled();
        $this->module->shouldReceive('getService')
            ->with('payplug.unified.payment_service_factory')
            ->andReturn(null);
        $this->domain_association_storage->shouldNotReceive('purge');

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(false)));
        $this->assertErrorLogged('/could not be removed: the payment service factory is not registered$/');
    }

    public function testTheSaveSucceedsAndAnErrorIsLoggedWhenTheFactoryCannotBeResolved()
    {
        $this->givenApplePayWasEnabled();
        $this->module->shouldReceive('getService')
            ->with('payplug.unified.payment_service_factory')
            ->andThrow(new \LogicException('service not found'));

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(false)));
        $this->assertErrorLogged('/could not be removed: LogicException: service not found$/');
    }

    public function testTheSaveSucceedsWhenTheErrorCannotBeLogged()
    {
        $this->givenApplePayWasEnabled();
        $this->domain_association_storage->shouldReceive('purge')->once()->andReturn(false);
        $logger = \Mockery::mock('Logger');
        $logger->shouldReceive('addLog')->andThrow(new \RuntimeException('log table missing'));
        $plugin = \Mockery::mock('Plugin');
        $plugin->shouldReceive([
            'getConfigurationClass' => $this->configuration_class,
            'getLogger' => $logger,
            'getModule' => $this->module_adapter,
            'getShop' => $this->shop_adapter,
        ]);
        $dependencies = \Mockery::mock('Dependencies');
        $dependencies->name = 'payplug';
        $dependencies->shouldReceive('getPlugin')->andReturn($plugin);
        $action = \Mockery::mock(\PayPlug\src\actions\ConfigurationAction::class, [$dependencies])
            ->makePartial()
            ->shouldAllowMockingProtectedMethods();

        $this->assertSame($this->getSuccess(), $action->savePaymentMethods($this->getDatas(false), $this->modal_translation));
    }

    public function testInMultishopTheDomainAssociationIsKeptWhileAnotherShopHasApplePayEnabled()
    {
        $this->givenApplePayWasEnabled();
        $this->givenShops([1 => 1, 2 => 1, 3 => 2]);
        $this->scoped_payment_methods = [
            '1/1' => json_encode(['applepay' => false]),
            '1/2' => json_encode(['applepay' => false]),
            '2/3' => json_encode(['applepay' => true]),
        ];
        $this->domain_association_storage->shouldNotReceive('purge');

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(false)));
        $this->logger->shouldHaveReceived('addLog')
            ->with(\Mockery::pattern('/^ConfigurationAction::savePaymentMethods\(\) - Apple Pay domain association kept: Apple Pay is enabled on shop 3$/'), 'info')
            ->once();
        $this->logger->shouldNotHaveReceived('addLog', [\Mockery::any(), 'error']);
    }

    public function testInMultishopTheDomainAssociationIsRemovedWhenNoShopHasApplePayEnabled()
    {
        $this->givenApplePayWasEnabled();
        $this->givenShops([1 => 1, 2 => 2]);
        $this->scoped_payment_methods = [
            '1/1' => json_encode(['applepay' => false]),
            '2/2' => '{"applepay":',
        ];
        $this->domain_association_storage->shouldReceive('purge')->once()->andReturn(true);

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(false)));
    }

    public function testInMultishopAnErrorIsLoggedWhenTheShopsCannotBeListed()
    {
        $this->givenApplePayWasEnabled();
        $this->shop_adapter->shouldReceive('isFeatureActive')->andReturn(true);
        $this->shop_adapter->shouldReceive('getShopIds')->andThrow(new \RuntimeException('shop table missing'));
        $this->domain_association_storage->shouldNotReceive('purge');

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(false)));
        $this->assertErrorLogged('/could not be removed: RuntimeException: shop table missing$/');
    }

    public function testEnablingApplePayDownloadsTheDomainAssociation()
    {
        $this->domain_association_action->shouldReceive('ensureStoredAction')->once()->andReturn(true);
        $this->domain_association_storage->shouldNotReceive('purge');

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(true)));
        $this->logger->shouldNotHaveReceived('addLog', [\Mockery::any(), 'error']);
    }

    public function testTheSaveSucceedsAndAnErrorIsLoggedWhenTheDomainAssociationCannotBeDownloaded()
    {
        $this->domain_association_action->shouldReceive('ensureStoredAction')->once()->andReturn(false);

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(true)));
        $this->assertErrorLogged('/^ConfigurationAction::savePaymentMethods\(\) - Apple Pay domain association could not be synchronised: /');
    }

    public function testTheSaveSucceedsAndAnErrorIsLoggedWhenTheDownloadThrows()
    {
        $this->domain_association_action->shouldReceive('ensureStoredAction')
            ->once()
            ->andThrow(new \RuntimeException('connection reset'));

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(true)));
        $this->assertErrorLogged('/could not be synchronised: RuntimeException: connection reset$/');
    }

    public function testTheSaveSucceedsAndAnErrorIsLoggedWhenTheDomainAssociationActionIsNotRegistered()
    {
        $this->module->shouldReceive('getService')
            ->with('payplug.action.apple_pay_domain_association')
            ->andReturn(null);

        $this->assertSame($this->getSuccess(), $this->save($this->getDatas(true)));
        $this->assertErrorLogged('/could not be synchronised: the action is not registered$/');
    }

    private function givenApplePayWasEnabled()
    {
        $this->previous_payment_methods = json_encode(['standard' => true, 'applepay' => true]);
    }

    /**
     * @param array $shops id_shop_group keyed by id_shop
     */
    private function givenShops(array $shops)
    {
        $this->shop_adapter->shouldReceive('isFeatureActive')->andReturn(true);
        $this->shop_adapter->shouldReceive('getShopIds')->andReturn($shops);
    }

    /**
     * @param string $pattern
     */
    private function assertErrorLogged($pattern)
    {
        $this->logger->shouldHaveReceived('addLog')
            ->with(\Mockery::pattern($pattern), 'error')
            ->once();
    }

    /**
     * @param \stdClass $datas
     *
     * @return array
     */
    private function save($datas)
    {
        return $this->action->savePaymentMethods($datas, $this->modal_translation);
    }

    /**
     * @param bool $applepay
     *
     * @return \stdClass
     */
    private function getDatas($applepay)
    {
        $datas = new \stdClass();
        $datas->enable_standard = true;
        $datas->enable_applepay = $applepay;

        return $datas;
    }

    /**
     * @return array
     */
    private function getSuccess()
    {
        return [
            'success' => true,
            'data' => [
                'title' => null,
                'msg' => 'modal.confirmation.text',
                'close' => 'modal.confirmation.submit',
            ],
            'send_telementry' => true,
        ];
    }
}
