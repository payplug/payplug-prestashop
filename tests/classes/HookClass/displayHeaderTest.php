<?php

namespace PayPlug\tests\classes\HookClass;

use PayPlug\classes\HookClass;
use PayPlug\src\models\classes\Oney\OneyAccountData;

/**
 * @group unit
 * @group class
 * @group hook_class
 */
class displayHeaderTest extends BaseHookClass
{
    const ONEY_ACCOUNT_DATA = [
        'allowed_countries' => ['FR'],
        'countries_metadata' => [
            'FR' => [
                'merchant_guid' => 'd5104abda4e74c45a78c08901107bb08',
                'oney_business_codes' => [
                    'x3_with_fees' => 'W3135',
                    'x4_with_fees' => 'W4144',
                    'x3_without_fees' => 'DLN04',
                    'x4_without_fees' => 'DLN05',
                ],
            ],
        ],
    ];

    private $context;
    private $js_defs = [];
    private $tools;
    private $widget_action;

    public function setUp(): void
    {
        parent::setUp();
        $this->js_defs = [];

        $this->config_class->shouldReceive('isAllowed')->andReturn(true)->byDefault();

        $this->configuration_values = [
            'payment_methods' => '{"oney":false,"applepay":false,"scalapay":true}',
            'embedded_mode' => 'redirect',
            'sandbox_mode' => '0',
        ];

        $media = \Mockery::mock('MediaAdapter');
        $media->shouldReceive('addJsDef')->andReturnUsing(function ($defs) {
            $this->js_defs = array_merge($this->js_defs, $defs);
        });

        $this->tools = \Mockery::mock('ToolsAdapter');
        $this->tools->shouldReceive('tool')->andReturn(false)->byDefault();

        $link = \Mockery::mock('Link');
        $link->shouldReceive('getModuleLink')->andReturn('https://shop.test/module/payplug/ajax');
        $this->context = new \stdClass();
        $this->context->link = $link;
        $context_adapter = \Mockery::mock('ContextAdapter');
        $context_adapter->shouldReceive('get')->andReturn($this->context);

        $logger = \Mockery::mock('Logger');
        $logger->shouldReceive('addLog')->andReturn(true);

        $this->plugin->shouldReceive([
            'getContext' => $context_adapter,
            'getLogger' => $logger,
            'getMedia' => $media,
            'getTools' => $this->tools,
        ]);
        $this->dependencies->shouldReceive('loadAdapterPresta')->andReturn(null);

        $this->widget_action = \Mockery::mock('ScalapayWidgetAction');
        $this->module->shouldReceive('getService')
            ->with('payplug.action.scalapay_widget')
            ->andReturn($this->widget_action)
            ->byDefault();

        $this->hook = new HookClass($this->dependencies);
    }

    public function testTheScalapayScriptIsAddedToTheHeader()
    {
        $script = '<script type="module" src="https://cdn.scalapay.com/widget/v5/js/scalapay-widget.js"></script>';
        $this->widget_action->shouldReceive('renderScriptTag')->once()->andReturn($script);

        $this->assertSame($script, $this->hook->renderHeader([]));
        $this->assertArrayHasKey('payplug_ajax_url', $this->js_defs);
        $this->assertSame('https://secure.payplug.com', $this->js_defs['PAYPLUG_DOMAIN']);
    }

    public function testDisplayHeaderItselfReturnsNoScript()
    {
        $this->module->shouldNotReceive('getService')->with('payplug.action.scalapay_widget');

        $this->assertNull($this->hook->displayHeader([]));
    }

    public function testNothingIsAddedWhenNoWidgetCanBeShown()
    {
        $this->widget_action->shouldReceive('renderScriptTag')->once()->andReturn('');

        $this->assertSame('', $this->hook->renderHeader([]));
    }

    public function testAScriptRenderingErrorDoesNotBreakTheHeader()
    {
        $this->widget_action->shouldReceive('renderScriptTag')->andThrow(new \RuntimeException('broken'));

        $this->assertSame('', $this->hook->renderHeader([]));
        $this->assertArrayHasKey('payplug_ajax_url', $this->js_defs);
    }

    public function testTheWidgetActionIsNotBuiltWhenScalapayIsOff()
    {
        $this->configuration_values['payment_methods'] = '{"oney":false,"applepay":false,"scalapay":false}';
        $this->module->shouldNotReceive('getService')->with('payplug.action.scalapay_widget');

        $this->assertSame('', $this->hook->renderHeader([]));
    }

    public function otherPageProvider()
    {
        yield ['index'];

        yield ['category'];

        yield ['order-confirmation'];
    }

    /**
     * @dataProvider otherPageProvider
     *
     * @param string $controller
     */
    public function testTheWidgetActionIsNotBuiltOnPagesWithoutWidget($controller)
    {
        $this->controller = $controller;
        $this->module->shouldNotReceive('getService')->with('payplug.action.scalapay_widget');

        $this->assertSame('', $this->hook->renderHeader([]));
    }

    public function widgetPageProvider()
    {
        yield ['product'];

        yield ['cart'];

        yield ['order'];
    }

    /**
     * @dataProvider widgetPageProvider
     *
     * @param string $controller
     */
    public function testTheScriptIsRequestedOnPagesWithAWidget($controller)
    {
        $this->controller = $controller;
        $this->widget_action->shouldReceive('renderScriptTag')->once()->andReturn('<script>');

        $this->assertSame('<script>', $this->hook->renderHeader([]));
    }

    public function oneyFeeModeProvider()
    {
        yield 'with fees' => [1, ['W3135', 'W4144']];

        yield 'with fees, stored as a string' => ['1', ['W3135', 'W4144']];

        yield 'without fees' => [0, ['DLN04', 'DLN05']];

        yield 'without fees, stored as a string' => ['0', ['DLN04', 'DLN05']];
    }

    /**
     * @dataProvider oneyFeeModeProvider
     *
     * @param int|string $oney_fees
     * @param string[] $expected
     */
    public function testTheOneyPopinGetsOnlyTheCodesOfTheMerchantFeeMode($oney_fees, $expected)
    {
        $this->enableOney($oney_fees, self::ONEY_ACCOUNT_DATA);

        $this->hook->displayHeader([]);

        $this->assertSame($expected, $this->js_defs['payplug_oney_business_transaction_codes']);
        $this->assertSame('d5104abda4e74c45a78c08901107bb08', $this->js_defs['payplug_oney_merchant_guid']);
    }

    public function testTheOneyPopinGetsNoCodeWhenTheFeeModeHasNoneInTheAccount()
    {
        $account_data = self::ONEY_ACCOUNT_DATA;
        $account_data['countries_metadata']['FR']['oney_business_codes'] = [
            'x3_with_fees' => 'W3135',
            'x4_with_fees' => 'W4144',
        ];
        $this->enableOney('0', $account_data);

        $this->hook->displayHeader([]);

        $this->assertSame([], $this->js_defs['payplug_oney_business_transaction_codes']);
    }

    /**
     * @dataProvider oneyFeeModeProvider
     *
     * @param int|string $oney_fees
     */
    public function testTheOneyPopinIsEnabledWhenTheFeeModeHasCodes($oney_fees)
    {
        $this->enableOney($oney_fees, self::ONEY_ACCOUNT_DATA);

        $this->hook->displayHeader([]);

        $this->assertFalse($this->js_defs['payplug_oney_popin_disabled']);
    }

    public function feeModeWithoutCodeProvider()
    {
        yield 'without fees, account with only with-fees codes' => ['0', [
            'x3_with_fees' => 'W3135',
            'x4_with_fees' => 'W4144',
        ]];

        yield 'with fees, account with only without-fees codes' => ['1', [
            'x3_without_fees' => 'DLN04',
            'x4_without_fees' => 'DLN05',
        ]];
    }

    /**
     * @dataProvider feeModeWithoutCodeProvider
     *
     * @param string $oney_fees
     */
    public function testTheOneyPopinIsDisabledWhenOnlyTheOtherFeeModeHasCodes($oney_fees, array $business_codes)
    {
        $account_data = self::ONEY_ACCOUNT_DATA;
        $account_data['countries_metadata']['FR']['oney_business_codes'] = $business_codes;
        $this->enableOney($oney_fees, $account_data);

        $this->hook->displayHeader([]);

        $this->assertTrue($this->js_defs['payplug_oney_popin_disabled']);
        $this->assertSame([], $this->js_defs['payplug_oney_business_transaction_codes']);
    }

    /**
     * @dataProvider oneyFeeModeProvider
     *
     * @param int|string $oney_fees
     */
    public function testTheOneyPopinKeepsTheDefaultOfferWhenTheAccountHasNoCode($oney_fees)
    {
        $account_data = self::ONEY_ACCOUNT_DATA;
        unset($account_data['countries_metadata']['FR']['oney_business_codes']);
        $this->enableOney($oney_fees, $account_data);

        $this->hook->displayHeader([]);

        $this->assertFalse($this->js_defs['payplug_oney_popin_disabled']);
        $this->assertSame([], $this->js_defs['payplug_oney_business_transaction_codes']);
    }

    public function testNothingIsRenderedWhenTheModuleIsNotAllowed()
    {
        $this->config_class->shouldReceive('isAllowed')->andReturn(false);
        $this->module->shouldNotReceive('getService')->with('payplug.action.scalapay_widget');

        $this->assertFalse($this->hook->displayHeader([]));
        $this->assertSame('', $this->hook->renderHeader([]));
    }

    /**
     * @param int|string $oney_fees
     */
    private function enableOney($oney_fees, array $account_data)
    {
        $this->configuration_values['payment_methods'] = '{"oney":true,"applepay":false,"scalapay":false}';
        $this->configuration_values['oney_fees'] = $oney_fees;
        $this->configuration_values['company_iso'] = 'fr';

        $this->tools->shouldReceive('tool')->with('strtoupper', \Mockery::any())->andReturnUsing(function ($tool, $value) {
            return strtoupper($value);
        });
        $this->context->language = (object) ['iso_code' => 'fr'];

        $oney_payment_method = \Mockery::mock('OneyPaymentMethod');
        $oney_payment_method->shouldReceive('getOneyAccountData')
            ->andReturn(OneyAccountData::fromAccountResponse($account_data));
        $payment_method_class = \Mockery::mock('PaymentMethodClass');
        $payment_method_class->shouldReceive('getPaymentMethod')->with('oney')->andReturn($oney_payment_method);
        $routes = \Mockery::mock('Routes');
        $routes->shouldReceive('getSourceUrl')->andReturn(['oney' => 'https://oney.test/loader.js']);
        $this->plugin->shouldReceive([
            'getPaymentMethodClass' => $payment_method_class,
            'getRoutes' => $routes,
        ]);
    }
}
