<?php
/**
 * 2013 - COPYRIGHT_YEAR Payplug SAS.
 *
 * NOTICE OF LICENSE
 *
 * This source file is subject to the Open Software License (OSL 3.0).
 * It is available through the world-wide-web at this URL:
 * https://opensource.org/licenses/osl-3.0.php
 * If you are unable to obtain it through the world-wide-web, please send an email
 * to contact@payplug.com so we can send you a copy immediately.
 *
 * DISCLAIMER
 *
 * Do not edit or add to this file if you wish to upgrade PayPlug module to newer
 * versions in the future.
 *
 * @author    Payplug SAS
 * @copyright 2013 - COPYRIGHT_YEAR Payplug SAS
 * @license   https://opensource.org/licenses/osl-3.0.php  Open Software License (OSL 3.0)
 *  International Registered Trademark & Property of Payplug SAS
 */

namespace PayPlug\src\application\adapter;

if (!defined('_PS_VERSION_')) {
    exit;
}

use PayPlug\src\interfaces\ShopInterface;

class ShopAdapter implements ShopInterface
{
    public function get($idShop = false)
    {
        if (!is_int($idShop)) {
            $idShop = false;
        }

        return new \Shop($idShop);
    }

    /**
     * @return int[] the shop group id of every active shop, keyed by shop id
     */
    public function getShopIds()
    {
        $shop_ids = [];
        foreach (\Shop::getShops(true) as $shop) {
            $shop_ids[(int) $shop['id_shop']] = (int) $shop['id_shop_group'];
        }

        return $shop_ids;
    }

    public function isFeatureActive()
    {
        return \Shop::isFeatureActive();
    }

    public function setContext()
    {
        return \Shop::setContext(\Shop::CONTEXT_ALL);
    }
}
